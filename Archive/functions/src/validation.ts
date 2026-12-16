import { HttpsError, type CallableRequest } from "firebase-functions/v2/https";

// Sensitive changes require the fresh ID token issued by reauthentication.
export const requireUser = (request: CallableRequest, recent = false) => {
    // Reading the identity supplied by Firebase Auth for this callable request.
    const auth = request.auth;
    if (!auth) throw new HttpsError("unauthenticated", "Sign in first.");

    // Sensitive operations accept sign-ins from the last five minutes.
    if (recent && !(auth.token.auth_time >= Date.now() / 1000 - 300)) {
        throw new HttpsError("failed-precondition", "Sign in again to continue.");
    }

    return auth.uid;
};

// Normalizing the address so capitalization and surrounding spaces don't bypass cooldowns.
export const validateEmail = (value: unknown) => {
    if (typeof value !== "string" || value.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())) {
        throw new HttpsError("invalid-argument", "Enter a valid email address.");
    }

    return value.trim().toLowerCase();
};

// Admin writes need the same password checks as src/utils/validation.ts.
export const validatePassword = (password: unknown) => {
    // Matching the symbols recognized by the sign-up and password change forms.
    const symbols = "!\"#$%&'()*,-./:;<>?@[\\]^_`{|}~";

    if (typeof password !== "string" || password.length < 8 || password.length > 4096
        || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/\d/.test(password)
        || !Array.from(symbols).some(symbol => password.includes(symbol))) {
        throw new HttpsError("invalid-argument", "Password requirements were not met.");
    }

    return password;
};
