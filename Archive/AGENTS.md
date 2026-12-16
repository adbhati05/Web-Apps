# Repository Guidelines

## Project Structure & Module Organization

This directory contains a React 19, TypeScript, and Vite frontend for a Firebase-backed social fashion app. Run project commands from `Archive/` (the Git root is its parent). Application code lives in `src/`: route-level screens are in `pages/`, reusable UI and co-located CSS are in `components/`, authentication helpers are in `auth/`, and Firebase access belongs in `services/`. Shared interfaces live in `src/types.ts`, routing is defined in `src/routes.tsx`, and Firebase initialization is in `src/firebase.ts`. Static images belong in `src/assets/`. Firestore and Storage policies (and the Firestore indexes) are maintained under `firebase/`.

## Build, Test, and Development Commands

- `npm install` installs the locked dependency set from `package-lock.json`.
- `npm run dev` starts the Vite development server with hot reload.
- `npm run build` runs strict TypeScript project checks and creates the production bundle in `dist/`.
- `npm run lint` checks all TypeScript and TSX files with ESLint.
- `npm run preview` serves the built bundle for a local production check.
- `npm run emulators` builds Functions and starts local Auth, Firestore, Storage, Functions and the Emulator UI. `npm run test:rules` starts its own Firestore and Storage emulators. Stop interactive emulators before running rules tests. Both require Java.
- Use Node 22 and install Functions dependencies with `npm --prefix functions ci`. Run `npm run build:functions` or `npm --prefix functions run build:watch` to compile `functions/src/` to `functions/lib/`.
- `npm run test:functions` runs Vitest in `functions/test/` against the running demo emulators. Test direct calls and actual trigger wiring. Clean up only the fixtures each test creates.
- `npm run deploy:functions` deploys to real dev. Only deploy when requested.
- `npm run deploy:rules` runs the suite and publishes Firestore rules, indexes and Storage rules to the real dev project. Reserve it for requested deployments.

## Coding Style & Naming Conventions

Follow the existing TypeScript/TSX style and keep strict typing intact. Use PascalCase for React components and their files (`PostCard.tsx`), camelCase for functions and variables, and `*.service.ts` for Firebase service modules. Components are functions; place their plain CSS beside them with a matching basename. Prefer CSS custom properties from `src/App.css` and existing responsive breakpoints. Keep Firebase calls in `src/services/`, and update security rules when data shapes or write patterns change. Run `npm run lint` before committing.

## Testing Guidelines

Run `npm run lint` and `npm run build`, then exercise affected routes and Firebase flows. For rule changes, update the matching `eval/tests/*.test.ts` and run `npm run test:rules` against `demo-archive`. The shared `as(uid)` helper represents a verified account. Use `unverified(uid)` to check email restrictions. No component or browser test runner is configured.

## Cloud Functions

Export handlers through `functions/src/index.ts`. Keep Admin SDK access server-side and check caller identity, recent authentication for sensitive operations, App Check and input validity. Triggers own chat previews, comment counts, username propagation and cleanup. Keep them safe under duplicate and out-of-order delivery. onEmailCreated sends private mail documents through Resend. The public confirmation pages check the Firebase operation before applying the code. Derive verification receipt recipients from Auth and the private queue. Mock Resend and FCM locally. Never log recipients or action links.

## Application Conventions

- Protected pages use `useSignedInUser()` for the live profile. Use `useUserAuth().requireVerification(action)` before restricted actions and preserve browsing, editing and removal where the rules permit them.
- Use `useAlert().showAlert` for feedback, inline messages for field errors, `logError` for failures and `LoadingSpinner` for pending views. Use the shared small `Modal` with Cancel and an action for confirmations.
- Keep settings in `SETTINGS_SECTIONS` and render the matching panel in `Settings.tsx`. Check mobile navigation at 500px and the tablet layout at 768px. Use the existing button height, radius and accent variables.
- Keep private preferences and blocks off public profiles. Use `commitWithLimit` for new comments and messages. Keep their timers, paths and server timestamps in sync with the rules. Use `docData` to convert stored timestamps for display, and unsubscribe from live listeners on cleanup.

## Commit & Pull Request Guidelines

Recent commits use concise, descriptive past-tense summaries such as `Adjusted styling behavior...`; keep each commit focused on one concern. Pull requests should explain the user-visible effect, list validation performed, link relevant issues, and include before/after screenshots for UI changes. Call out Firestore or Storage rule changes explicitly.

## Security & Configuration

Keep project setup steps, Firebase console changes and API integration checklists in `planning/adjustments.txt`. The dev server uses real dev data. Never commit `.env` files, credentials, or production data. Keep client service behavior and the files in `firebase/` synchronized.
