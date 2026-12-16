import { onDocumentCreated } from "firebase-functions/v2/firestore";
import { defineSecret } from "firebase-functions/params";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import * as logger from "firebase-functions/logger";

const resendKey = defineSecret("RESEND_API_KEY");
const emulator = process.env.FUNCTIONS_EMULATOR === "true";

// This function triggers whenever an account action queues a new email.
export const onEmailCreated = onDocumentCreated(
    {
        document: "mail/{mailId}",
        retry: true,

        // Keeping the Functions emulator from requesting the deployed API key.
        secrets: emulator ? [] : [resendKey]
    },
    async (event) => {
        const mailId = event.params.mailId;
        const mail = event.data;

        if (!mail) {
            logger.error("Email snapshot unavailable.", { mailId });
            return;
        }

        // A retry receives the original snapshot even if the email has already been sent.
        const current = await mail.ref.get();
        if (!current.exists || !current.createTime?.isEqual(mail.createTime)) return;

        const state = current.get("delivery.state");
        if (state && state !== "RETRYING") return;

        // Recording only delivery metadata. Action links and recipients stay out of logs.
        const record = (state: string, details: { id?: string, status?: number } = {}) =>
            mail.ref.update({
                delivery: { state, ...details, updatedAt: FieldValue.serverTimestamp() }
            }, { lastUpdateTime: current.updateTime });

        // Account actions queue one recipient and both message formats.
        const { to, message, expiresAt } = mail.data();
        if (!(expiresAt instanceof Timestamp) || !Array.isArray(to) || to.length !== 1
            || typeof to[0] !== "string" || !to[0].trim()
            || ![message?.subject, message?.html, message?.text].every(value => typeof value === "string" && value.trim())) {
            logger.error("Invalid queued email.", { mailId });
            await record("FAILED");
            return;
        }

        // Firestore may retain expired documents until the next TTL cleanup.
        if (expiresAt.toMillis() <= Date.now()) {
            await record("EXPIRED");
            return;
        }

        // Exercising the trigger locally without contacting Resend.
        if (emulator) {
            await record("SKIPPED");
            return;
        }

        // Reusing the document ID prevents duplicate sends if the response is lost
        // or the function stops before saving Resend's message ID.
        let response: Response;
        try {
            response = await fetch("https://api.resend.com/emails", {
                method: "POST",
                headers: {
                    "Authorization": `Bearer ${resendKey.value()}`,
                    "Content-Type": "application/json",
                    "Idempotency-Key": `archive/${mailId}`
                },
                body: JSON.stringify({
                    from: "Archive <noreply@usearchive.app>",
                    to,
                    subject: message.subject,
                    html: message.html,
                    text: message.text
                }),
                signal: AbortSignal.timeout(15000)
            });
        } catch {
            await record("RETRYING");
            throw new Error("Email request failed.");
        }

        // Retrying temporary failures, including concurrent requests with the same key.
        if (!response.ok) {
            const status = response.status;
            const retry = [408, 409, 429].includes(status) || status >= 500;

            await record(retry ? "RETRYING" : "FAILED", { status });
            logger.error("Resend rejected the email request.", { mailId, status });

            if (retry) throw new Error("Temporary email delivery failure.");
            return;
        }

        // Acceptance confirms that Resend queued the email. Inbox delivery is tracked separately.
        const result = await response.json().catch(() => null);
        const id = result?.id;

        if (typeof id !== "string" || !id) {
            await record("RETRYING");
            throw new Error("Missing Resend message ID.");
        }

        await record("ACCEPTED", { id });
        logger.info("Email accepted by Resend.", { mailId });
    }
);
