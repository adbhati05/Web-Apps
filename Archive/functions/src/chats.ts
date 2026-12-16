import { onDocumentCreated, onDocumentDeleted, onDocumentUpdated } from "firebase-functions/v2/firestore";
import { FieldValue, getFirestore, type QueryDocumentSnapshot, Timestamp } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";
import * as logger from "firebase-functions/logger";

// All three triggers listen to individual messages within a chat.
const messages = "chats/{chatId}/messages/{messageId}";

// Read the current message so a delayed event can't undo an edit or restore unsent text.
const refreshPreview = async (snapshot: QueryDocumentSnapshot) => {
    // Following the message reference up through its collection to the chat document.
    const chat = snapshot.ref.parent.parent!;

    return getFirestore().runTransaction(async transaction => {
        // Account deletion can remove the chat before the message trigger runs.
        const parent = await transaction.get(chat);
        if (!parent.exists) return;

        // Comparing the original send time with the message currently shown in the chat list.
        const previous = parent.get("lastMessage");
        const { senderId, createdAt: sent } = snapshot.data();
        const createdAt = typeof sent === "string" ? Timestamp.fromDate(new Date(sent)) : sent;
        const previousTime = previous?.createdAt;

        // Older chats may still have ISO strings. Break timestamp ties by message ID.
        const time = typeof previousTime === "string" ? Timestamp.fromDate(new Date(previousTime)) : previousTime;
        if (time && (time > createdAt || (time.isEqual(createdAt) && previous.messageId > snapshot.id))) return;

        // Reading the latest text even if the message changed while this event was waiting.
        const message = await transaction.get(snapshot.ref);
        const editedAt = message.get("editedAt");

        // An unsent message keeps its place in the list with an empty preview.
        const lastMessage = {
            messageId: snapshot.id,
            senderId,
            createdAt,
            text: message.get("text") ?? "",
            ...(editedAt && { editedAt }),
            ...(!message.exists && { unsent: true })
        };

        // Reusing the send time keeps edits and unsends from moving a chat to the top.
        transaction.update(chat, { lastMessage, updatedAt: createdAt });

        // Only the first transition to a new, visible message should send a push.
        if (message.exists && previous?.messageId !== snapshot.id) {
            return (parent.get("participantIds") as string[]).find(uid => uid !== senderId);
        }

        return undefined;
    });
};

// Send a generic alert so private chat text never appears on a lock screen.
export const notifyRecipient = async (uid: string) => {
    // Loading only the recipient's private browser registrations.
    const ref = getFirestore().doc(`users/${uid}/private/tokens`);
    const devices: unknown[] = (await ref.get()).get("devices") ?? [];
    const tokens = devices.filter((value): value is string => typeof value === "string" && value.length > 0);

    // Skipping delivery when no browser opted in or the Functions emulator is running.
    if (!tokens.length || process.env.FUNCTIONS_EMULATOR === "true") return;

    const result = await getMessaging().sendEachForMulticast({ tokens, data: { action: "message" } });

    // FCM returns responses in token order. Only remove registrations confirmed as expired.
    const expired = tokens.filter((_, index) =>
        result.responses[index].error?.code === "messaging/registration-token-not-registered"
    );

    if (expired.length) await ref.update({ devices: FieldValue.arrayRemove(...expired) });
    if (result.failureCount) logger.warn("Message notifications failed.", { count: result.failureCount });
};

// Updating the preview before sending a notification to the other participant.
export const onMessageCreated = onDocumentCreated(messages, async event => {
    if (!event.data) return;

    const recipient = await refreshPreview(event.data);
    if (recipient) await notifyRecipient(recipient);
});

// Refreshing edited text without sending a second notification.
export const onMessageUpdated = onDocumentUpdated(messages, async event => {
    if (event.data) await refreshPreview(event.data.after);
});

// Using the pre-deletion snapshot to identify the message that was unsent.
export const onMessageDeleted = onDocumentDeleted(messages, async event => {
    if (event.data) await refreshPreview(event.data);
});
