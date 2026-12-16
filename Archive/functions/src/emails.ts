import { createHash } from "node:crypto";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import * as logger from "firebase-functions/logger";
import { buildEmail, type EmailAction } from "./templates/email";
import { requireUser, validateEmail, validatePassword } from "./validation";

// Requiring App Check for every email action, including signed-out password resets.
const options = { enforceAppCheck: true };

// Only these three messages contain a Firebase action code.
const routes = {
    verify: ["/verify-email", "verifyEmail"],
    change: ["/confirm-email-change", "verifyAndChangeEmail"],
    reset: ["/reset-password", "resetPassword"]
} as const;

// Building every link from the trusted frontend origin. Only the one-time code comes from Firebase.
const actionLink = (action: keyof typeof routes, code: string) => {
    const origin = process.env.APP_ORIGIN || (process.env.FUNCTIONS_EMULATOR ? "http://localhost:5173" : "");
    const [path, mode] = routes[action];
    const link = new URL(path, origin);

    link.searchParams.set("mode", mode);
    link.searchParams.set("oobCode", code);
    return link.href;
};

// Keeping the same 24-hour cleanup policy for action links and security notices.
const mailData = (email: string, action: EmailAction, link?: string) => ({
    to: [email],
    message: buildEmail(action, link),
    expiresAt: Timestamp.fromMillis(Date.now() + 86400000)
});

// Locating the original private message without putting a usable code in a document ID.
const verificationMail = (code: string) =>
    getFirestore().collection("mail").doc(createHash("sha256").update(code).digest("hex"));

// Reserve a minute per action and address before generating a one-time link.
const sendLink = async (
    email: string,
    action: keyof typeof routes,
    generate: () => Promise<string>,
    uid?: string
) => {
    const db = getFirestore();

    // Hashing the normalized address and action keeps email addresses out of document IDs.
    const id = createHash("sha256").update(action + ":" + email.toLowerCase()).digest("hex");
    const limit = db.collection("emailLimits").doc(id);

    // Checking and setting the cooldown together prevents simultaneous resends from both succeeding.
    const reserved = await db.runTransaction(async transaction => {
        const previous = await transaction.get(limit);
        if (previous.get("expiresAt")?.toMillis() > Date.now()) return false;

        transaction.set(limit, { expiresAt: Timestamp.fromMillis(Date.now() + 60000) });
        return true;
    });

    if (!reserved) throw new HttpsError("resource-exhausted", "Wait a minute before requesting another email.");

    // Generating a link only after this request has reserved its cooldown.
    const code = new URL(await generate()).searchParams.get("oobCode");
    if (!code) throw new HttpsError("internal", "Missing email action code.");

    const mail = mailData(email, action, actionLink(action, code));

    // Only verification and email changes can produce a verification receipt.
    if (uid) await verificationMail(code).create({ ...mail, uid });
    else await db.collection("mail").add(mail);
};

// Looking up the account's current email in Auth rather than trusting a submitted address.
const accountEmail = async (uid: string) => {
    const { email } = await getAuth().getUser(uid);
    if (!email) throw new HttpsError("failed-precondition", "No email on this account.");

    return email;
};

// Sign-up and the Verify button share the same verification email and cooldown.
export const requestVerification = onCall(options, async request => {
    const uid = requireUser(request);
    const { email, emailVerified } = await getAuth().getUser(uid);
    if (!email || emailVerified) throw new HttpsError("failed-precondition", "Verification is unavailable.");

    await sendLink(email, "verify", () => getAuth().generateEmailVerificationLink(email), uid);
});

// Requiring a recent sign-in before sending a confirmation link to the new address.
export const requestEmailChange = onCall(options, async request => {
    const uid = requireUser(request, true);
    const current = await accountEmail(uid);
    const email = validateEmail(request.data?.email);

    if (current.toLowerCase() === email) throw new HttpsError("invalid-argument", "Choose a new email.");

    // Firebase keeps the original address until the recipient confirms the change.
    await sendLink(email, "change", () => getAuth().generateVerifyAndChangeEmailLink(current, email), uid);
});

// Verification can finish on a different device. Never trust a client-supplied UID or recipient.
export const sendVerificationReceipt = onCall(options, async request => {
    const code = request.data?.code;
    if (typeof code !== "string" || !code || code.length > 2048) {
        throw new HttpsError("invalid-argument", "Invalid verification code.");
    }

    const original = verificationMail(code);
    const snapshot = await original.get();
    const mail = snapshot.data();

    // Only send once Firebase confirms the new address on the original account.
    if (!mail?.uid || mail.expiresAt.toMillis() <= Date.now()) return;
    const user = await getAuth().getUser(mail.uid);
    if (!user.emailVerified || user.email?.toLowerCase() !== mail.to[0].toLowerCase()) return;

    // A stable receipt ID prevents duplicates without modifying a message still being delivered.
    const receipt = original.parent.doc(`verified-${original.id}`);
    await getFirestore().runTransaction(async transaction => {
        if ((await transaction.get(receipt)).exists) return;

        transaction.create(receipt, mailData(mail.to[0], "verified"));
    });
});

// Accepting reset requests from the signed-out login form.
export const requestPasswordReset = onCall(options, async request => {
    const email = validateEmail(request.data?.email);

    try {
        await sendLink(email, "reset", () => getAuth().generatePasswordResetLink(email));
    } catch (error) {
        // Never reveal whether this address exists, is cooling down or has a pending link.
        if (!(error instanceof HttpsError) && !(error instanceof Error && "code" in error && error.code === "auth/user-not-found")) {
            logger.error("Unable to queue a password reset.");
        }
    }
});

// Checking recent authentication and password strength before changing the account.
export const changePassword = onCall(options, async request => {
    const uid = requireUser(request, true);
    const password = validatePassword(request.data?.password);
    const email = await accountEmail(uid);

    // Only queue the security notice if the Auth update succeeds.
    await getAuth().updateUser(uid, { password });

    // A mail failure must never tell the user that a successful password change failed.
    try {
        await getFirestore().collection("mail").add(mailData(email, "password"));
    } catch {
        logger.error("Unable to queue password change notification.");
    }
});
