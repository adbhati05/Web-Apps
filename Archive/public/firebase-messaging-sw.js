// Archive sends data-only pushes so the browser never displays private message text.
self.addEventListener("push", event => {
    if (event.data?.json().data?.action !== "message") return;

    // Keeping the worker alive until the browser displays the alert.
    event.waitUntil(self.registration.showNotification("Archive", {
        body: "You have a new message."
    }));
});

// Opening the chat list without putting participant details in the notification.
self.addEventListener("notificationclick", event => {
    event.notification.close();
    event.waitUntil(self.clients.openWindow("/chat"));
});
