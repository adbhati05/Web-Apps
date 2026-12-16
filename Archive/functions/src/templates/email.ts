// Each action supplies its subject, message and optional button label.
const actions = {
    verify: ["Verify your email", "Confirm your email address to finish setting up your Archive account.", "Verify email"],
    reset: ["Reset your password", "Use this link to choose a new password for Archive.", "Reset password"],
    change: ["Confirm your new email", "Confirm this address to use it for your Archive account.", "Confirm email"],
    verified: ["Email verified", "Your email address has been verified for your Archive account. You’re all set.", ""],
    password: ["Your password changed", "Your Archive password was changed. If you didn’t make this change, reset your password immediately.", ""]
};

export type EmailAction = keyof typeof actions;

// Inline styles and a plain-text alternative keep the message readable across email clients.
export const buildEmail = (action: EmailAction, link?: string) => {
    const [subject, body, label] = actions[action];

    const footer = link ? "If you didn’t request this, you can ignore this email." : "";

    // Escaping the URL for the HTML button while preserving the original link in plain text.
    const url = link?.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

    // Matching the 44px button in App.css with a 40px line and two 2px borders.
    // Email clients need the styles inline since they can't load the app's stylesheet.
    const buttonStyle = "display:inline-block;background-color:lightblue;color:black;border:2px solid black;"
        + "border-radius:22px;padding:0 25px;font-size:18px;line-height:40px;text-decoration:none;";

    // Security notices have no action link, so they omit the button.
    const button = url ? `<p style="margin:32px 0">
        <a href="${url}" style="${buttonStyle}">${label}</a>
    </p>` : "";

    // Returning both formats for Resend in the same queued message.
    return {
        subject: `Archive | ${subject}`,
        text: ["Archive", subject, body, link, footer].filter(Boolean).join("\n\n"),
        html: `<div style="background:ghostwhite;color:black;padding:24px;font:16px Helvetica,Arial,sans-serif">
            <div style="max-width:500px;margin:auto;background:aliceblue;border:1px solid #444;border-radius:12px;padding:24px">
                <strong>Archive</strong>
                <h2>${subject}</h2>
                <p>${body}</p>
                ${button}
                <small>${footer}</small>
            </div>
        </div>`
    };
};
