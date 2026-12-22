// Only show generic text on the lock screen. Resolve names and content after sign-in.
self.addEventListener("push", event => {
    const data = event.data?.json()?.data;
    if (!data) return;

    // A message opens its conversation. Home looks up the other alerts by ID in the signed-in user's inbox.
    if (data.action === "message") {
        const url = data.chatId ? "/chat?conversation=" + encodeURIComponent(data.chatId) : "/chat";
        event.waitUntil(self.registration.showNotification("Archive", {
            body: "You have a new message.", data: { url }
        }));
    } else if (data.action === "activity" && /^[a-f0-9]{64}$/.test(data.id)) {
        event.waitUntil(self.registration.showNotification("Archive", {
            body: "You have new activity.", data: { url: "/?activity=" + data.id }
        }));
    }
});

// Older message notifications have no saved destination.
self.addEventListener("notificationclick", event => {
    event.notification.close();
    event.waitUntil(self.clients.openWindow(event.notification.data?.url || "/chat"));
});
