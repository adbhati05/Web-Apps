import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";
import * as logger from "firebase-functions/logger";

// Only routing IDs go to FCM. The service worker supplies the generic lock screen text.
type PushDestination = { action: "message"; chatId: string } | { action: "activity"; id: string };

export const notifyRecipient = async (uid: string, data: PushDestination) => {
    // Loading only the recipient's private browser registrations.
    const ref = getFirestore().doc(`users/${uid}/private/tokens`);
    const devices: unknown[] = (await ref.get()).get("devices") ?? [];
    const tokens = devices.filter((value): value is string => typeof value === "string" && value.length > 0);

    // Skipping delivery when no browser opted in or the Functions emulator is running.
    if (!tokens.length || process.env.FUNCTIONS_EMULATOR === "true") return;

    // Sending the same destination to each browser the recipient has connected to their account.
    const result = await getMessaging().sendEachForMulticast({ tokens, data: { ...data } });

    // FCM returns responses in token order. Only remove registrations confirmed as expired.
    const expired = tokens.filter((_, index) =>
        result.responses[index].error?.code === "messaging/registration-token-not-registered"
    );

    // Remove just the expired tokens so a browser added while the push was going out stays registered.
    if (expired.length) await ref.update({ devices: FieldValue.arrayRemove(...expired) });
    if (result.failureCount) logger.warn("Browser notifications failed.", { count: result.failureCount });
};
