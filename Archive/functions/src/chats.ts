import { onDocumentCreated, onDocumentDeleted, onDocumentUpdated } from "firebase-functions/v2/firestore";
import { getFirestore, type QueryDocumentSnapshot, Timestamp } from "firebase-admin/firestore";
import { notifyRecipient } from "./push";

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

// Updating the preview before sending a notification to the other participant.
export const onMessageCreated = onDocumentCreated(messages, async event => {
    if (!event.data) return;

    const recipient = await refreshPreview(event.data);
    if (!recipient) return;

    // Muting message alerts leaves the chat preview and read receipts intact.
    const db = getFirestore();
    const sender = event.data.get("senderId");

    // Either person could have blocked the other between the message being sent and the trigger running.
    const [settings, incoming, outgoing] = await db.getAll(
        db.doc(`users/${recipient}/private/settings`),
        db.doc(`users/${recipient}/blocked/${sender}`),
        db.doc(`users/${sender}/blocked/${recipient}`)
    );

    if (settings.get("notifications.messages") === false || incoming.exists || outgoing.exists) return;
    await notifyRecipient(recipient, { action: "message", chatId: event.params.chatId });
});

// Refreshing edited text without sending a second notification.
export const onMessageUpdated = onDocumentUpdated(messages, async event => {
    if (event.data) await refreshPreview(event.data.after);
});

// Using the pre-deletion snapshot to identify the message that was unsent.
export const onMessageDeleted = onDocumentDeleted(messages, async event => {
    if (event.data) await refreshPreview(event.data);
});
