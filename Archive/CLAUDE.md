# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Repository layout

The git repository root is the parent `Web-Apps/` folder, which contains multiple independent projects (`Archive`, `ArtistSearch`, `igneous-rocks`). This file covers `Archive` (formerly `CRUDApp`, and the app was formerly called FitLog), a work-in-progress social fashion/outfit-posting app (React 19 + TypeScript + Vite + Firebase). Run all commands from the `Archive/` directory.

## Commands

```sh
npm run dev       # Start Vite dev server
npm run build     # Type-check (tsc -b) then build with Vite
npm run lint      # ESLint (flat config, typescript-eslint + react-hooks)
npm run preview   # Preview production build
npm run test:rules  # Firestore + Storage rules tests on the local emulators (eval/tests/, needs Java)
npm run emulators     # Build Functions and start Auth, Firestore, Storage, Functions and the UI
npm --prefix functions run build:watch
npm run build:functions
npm run test:functions  # Uses the running demo emulators
npm run deploy:functions  # Deploy to real dev only when requested
npm run deploy:rules  # Run the rules tests, then deploy Firestore rules + indexes and Storage rules to the dev project
```

Both suites use Vitest. `eval/tests/` checks client permissions with temporary Firestore and Storage emulators. Stop interactive emulators before running it. `functions/test/` checks backend effects using Admin fixtures and running emulators. React views still need browser checks.

## Cloud Functions

Use Node 22 and install dependencies separately under `functions/`. Export functions from `functions/src/index.ts`. The watcher compiles to `lib/`. Keep Admin SDK access on the server. Validate identity and inputs inside callables, enforce App Check, and use recent authentication for sensitive changes. Triggers must tolerate duplicate and delayed events. Keep setup steps in `planning/adjustments.txt`.

## Environment

Firebase config is read from Vite env vars (`VITE_FIREBASE_*`) in `src/firebase.ts`. `.env.development` and `.env.production` exist locally but are gitignored — never commit them. If they're missing, the app cannot connect to Firebase.

App Check debug tokens belong to one browser profile. Set `VITE_APPCHECK_DEBUG_TOKEN` in `.env.development.local` to a token registered in the Firebase console so every local profile shares it. Without it, Search returns 401 in unregistered profiles. Only the dev server reads it.

Keep project setup and integration checklists in `planning/adjustments.txt`.

Firebase projects (aliases in `.firebaserc`):
- `default` → `demo-archive`: emulator only (rules tests). Any `firebase` command without `--project` lands here, so nothing touches a real project by accident.
- `dev` → `fitlog-9ffc1` (the dev project): the only real project so far. Its ID still says fitlog because the app was called FitLog when it was created, and Firebase project IDs can't be renamed; only its display name in the console can change. Don't rename it in code or rules. `.env.development` points at it, so `npm run dev` reads and writes real (dev) data. `npm run deploy:rules` runs the rules tests and, if they pass, deploys `firebase/firestore.rules`, `firebase/firestore.indexes.json`, and `firebase/storage.rules` to it. Deploy rules this way, not by pasting into the console.
- `prod`: reserved, not created yet. Production gets its own Firebase project before launch: add it as `prod` in `.firebaserc`, add a separate `deploy:rules:prod` script, and fill `.env.production` (currently empty, so a production build has no Firebase config). Never point `dev` scripts or `.env.development` at the production project.

## Architecture

Three layers, top to bottom:

1. **Pages & routing** — `src/routes.tsx` defines a `createBrowserRouter` where all app pages (`Home`, `Post`, `Profile`, `Chat`, `StyleBoard`, `Settings` in `src/pages/`) are children of `ProtectedRoutes` (`src/auth/ProtectedRoutes.tsx`), which redirects unauthenticated users to `/login` and shows the full-screen `Loading` page while the auth state and profile load (see `status` below). Routes with URL params: `/profile/:username`, `/chat/:username`, `/settings/:section`. Only `/login`, `/signup`, `/verify-email`, `/confirm-email-change`, `/reset-password` (where a password reset email's link lands; `ResetPasswordCard` checks the link's `oobCode` and sets the new password via `authService.verifyResetCode`/`confirmReset`), and the catch-all `*` (404) are public. Every route uses `Error` (`src/pages/Error.tsx`) as its `errorElement`; it shows a 404 or a "Something went wrong" screen depending on `useRouteError()`.

2. **Contexts** — `App.tsx` wraps everything in `AlertProvider` (outermost) and `UserAuthProvider`:
   - `UserAuthProvider` (`src/auth/UserAuthContext.tsx`) — `useUserAuth()` gives `user` (the Firebase `User`), `userInfo` (the app's Firestore profile, see `UserInfo` in `src/types.ts`), `status` (`'loading' | 'signedOut' | 'ready' | 'noProfile' | 'error'`), `signUp`/`signIn`/`signOut`, and `deleteAccount`. Once Auth reports a user, the context keeps an `onSnapshot` listener on their user doc (`profileService.subscribeToUserInfo`), so edits to it (Settings, follows) show up everywhere on their own; no manual refresh is needed. `ProtectedRoutes` renders pages only when `status` is `'ready'` (`'loading'` shows `Loading`, `'signedOut'` redirects to `/login`, `'error'`/`'noProfile'` throw to the `Error` page, which then offers Sign out). Inside protected pages, use `useSignedInUser()`, which returns the non-null `UserInfo`, instead of checking `userInfo` for null.
   - `AlertProvider` (`src/alerts/AlertContext.tsx`) — components call `useAlert().showAlert(type, message)` with `'error' | 'warning' | 'success' | 'info'`. Renders `AlertStack` (toasts at the top of the screen, auto-dismissing). Errors and success updates are one system on purpose. Never use the browser's `alert()`.

3. **Services** — all Firebase access goes through the service objects in `src/services/`; components should not call Firestore/Storage APIs directly:
   - `auth.service.ts` calls the backend for registration, account deletion, authentication emails and signed-in password changes. Firebase Auth handles sign-in, reauthentication and completing resets. Username changes atomically replace a claim and update the profile.
   - `notification.service.ts` listens for activity, category settings and unread state, and manages browser tokens. The drawer groups social activity by local date. Chat owns the unread message badge. Its shared subscription counts incoming messages after each read receipt and releases the listeners when read or signed out. Social rows use recipient-only documents created by `functions/src/notifications.ts`. The worker opens `/?activity=...` or `/chat?conversation=...` using IDs only.
   - `profile.service.ts` — `subscribeToUserInfo` (the auth context's listener on the signed-in user's doc), profile lookups by UID/username (with an in-memory `profileCache`, capped at 500 and cleared on sign-out via `clearCache`; pass `fresh = true` to bypass it) and `updateProfile` for the owner-editable fields.
   - `post.service.ts` — CRUD on the `posts` collection plus likes and comments, which live in `posts/{id}/likes/{uid}` and `posts/{id}/comments/{commentId}` subcollections. Like writes include the counter in the same batch. Triggers recount comments and remove orphaned data. `commentCount` on the post includes replies. There's no post cache (each page fetches what it shows). The feed is paginated: `getPosts(cursor?)` returns `{ posts, cursor, hasMore }` (`FEED_PAGE_SIZE` per page, cursor = the last post's snapshot for `startAfter`), and `PostFeed` loads the next page on scroll (an `IntersectionObserver` on the feed's end) with a Load more button as the retry. Every paginated list follows that shape: `getComments(postId, options?)` (`COMMENT_PAGE_SIZE`, oldest first; `PostOverlay` has the same observer + Load more), `getPostsByUser(uid, cursor?)` (`PROFILE_PAGE_SIZE`, needs the composite index in `firebase/firestore.indexes.json`; `Profile` paginates its grid the same way), and `followService.getFollowers/getFollowing(uid, cursor?)` (`FOLLOW_PAGE_SIZE`; Chat only uses the first page). "Did I like these?" is one collection-group query per page (`getLikedPostIds`, `getLikedCommentIds`: `in` on the exact like paths, so those page sizes stay <= 30), allowed by the top-level `match /{path=**}/likes` rule; its index lives in `firebase/firestore.indexes.json`. `createPost`/`deletePost` also move the owner's `postCount` on their user doc in the same batch (the rules require it); the profile header shows that, since its grid only holds the loaded pages. `updatePost`/`deletePost` also notify `subscribeToPostChanges` listeners (in this tab only, not `onSnapshot`), which is how the feed and the profile grid drop or update a post edited from the overlay; any new list of posts should subscribe the same way.
   - `CommentFilter` controls the list only. Only a piece's Comment action attaches it to the draft. Apply the `piece.pieceId` equality filter before pagination and leave replies scoped to their parent. Switching filters invalidates outstanding page requests.
   - `postService.fetchCommentPage` loads authors and likes for both PostOverlay and CommentThread. `postService.mergeComments` combines pages in chronological order without duplicate rows. Each thread pages its own replies under the top-level comment. Replies to replies point to a sibling by ID and UID. A reply updates its thread's `replyCount` and the post's `commentCount` in one transaction (`refreshCounts` in `functions/src/posts.ts`, also used by `functions/src/scripts/backfillComments.ts`).
   - `settings.service.ts` reads and writes owner-only messaging preferences. Missing settings allow everyone. `follow.service.ts` also manages private blocks. Blocks prevent incoming messages and comments on the owner's posts without changing follows.
   - `limits.service.ts` pairs each new comment or message with a private server timestamp and document path. Keep the five-second comment and one-second message windows synchronized with the rules.
   - `follow.service.ts` — `toggleFollow` writes both mirrored docs (`users/{target}/followers/{me}` and `users/{me}/following/{target}`) and both counters in one batch; `getListPage` combines `getFollowers`/`getFollowing` with fresh profiles and the viewer’s follow status. `FollowListModal` uses `AccountRow` for both lists.
   - `search.service.ts` calls `searchArchive` for ordered IDs and reads the corresponding public docs under client rules. `functions/src/search.ts` maintains private accountSearch and postSearch entries. Check both block directions and optional profile/list membership on the server. Keep account and post cursors separate.
   - `suggestion.service.ts` samples up to ten follows from each of your five most recent follows and fills gaps from one page of popular profiles. The candidate cache clears on auth changes. `RightSideBar` watches your follows and blocks for those IDs only while visible above 900px.
   - `chat.service.ts` — one-to-one chats in `chats/{uidA_uidB}` (sorted UIDs) with `messages` subcollections. Uses `onSnapshot` listeners (`subscribeToChats`, `subscribeToMessages`, which return unsubscribe functions that must run in `useEffect` cleanup) instead of a cache. The chat doc is created with the first message. Only triggers update previews and recency. The chat list waits for the first preview.
   - `archive.service.ts` / `fit.service.ts` — the style board, both private (owner-only rules) and both `onSnapshot`-based like chat. The archive (`users/{uid}/archive`, shown to users as their Collection so it isn't confused with the app's name) holds copies of pieces: favorites (doc ID `postId_pieceId`, so a piece can't be favorited twice) and the user's own pieces. Fits (`users/{uid}/fits`) hold an optional name plus five sections (`FIT_SECTIONS`: headwear, tops, bottoms, footwear, accessories) of copied pieces. New fit pieces copied from favorites retain the source post ID. Those copies are a fallback: `StyleBoard` listens to the source posts and `getCurrentPiece` (`src/utils/pieces.ts`) shows the piece's current name and details, matched by piece ID. Nothing is written back, so a deleted post or piece falls back to the saved copy. `PieceThumbnail` shares one post listener per outfit through `archiveService.subscribeToSource`. Older fits can use the matching archive entry. Unnamed fits are labeled `Fit #n` by board position (`getFitLabel`).
   - `storage.service.ts` — image upload to Firebase Storage. Always compresses to JPEG via `browser-image-compression` first and uploads the compressed `File` directly; if compression fails it throws `ImageProcessingError`, whose message is safe to show users (pages check `instanceof` and show a generic message for any other error). Paths are `posts/{uid}/{timestamp}.jpg` and `profile/{uid}/{timestamp}.jpg`; every upload gets a unique path, so no cache-busting is needed. `onPostDeleted` validates the owner and file path before removing the image.

Shared data shapes (`UserInfo`, `Post`, `PieceDetail`, `PostPiece`, `Like`, `Comment`, `CommentPiece`, `Follow`, `Chat`, `MessagePreview`, `MessageReply`, `Message`, `ArchivedPiece`, `FitSection`, `FitPiece`, `Fit`) live in `src/types.ts`. Timestamps are ISO strings in `src/types.ts` and everywhere above the services, but Firestore stores them as server `Timestamp`s: services write every `createdAt`/`updatedAt`/`editedAt`/`lastRead` with `serverTimestamp()`, and the rules accept only that (`isNow` in `firebase/firestore.rules`, i.e. `== request.time`), so the writer's clock is never trusted. Services read docs through `docData` (`src/utils/timestamps.ts`), which converts Timestamps back to ISO strings (with `serverTimestamps: 'estimate'` for pending writes). Updates freeze `createdAt` and must not resend it (use `updateDoc` with only the changed fields, since a converted ISO string won't equal the stored Timestamp). Any new collection with a timestamp should follow the same pattern. Shared input checks (`getUsernameError`, `getEmailError`, `getPasswordError`) live in `src/utils/validation.ts`, used by both sign-up and the Account info settings. Every input length/count limit (`USERNAME_MIN/MAX`, `DISPLAY_NAME_MAX`, `BIO_MAX`, `CAPTION_MAX`, `PIECES_MAX`, `PIECE_FIELD_MAX`, `COMMENT_MAX`, `MESSAGE_MAX`, `FIT_NAME_MAX`, `FIT_SECTION_MAX`) lives in `src/utils/limits.ts`; each mirrors a check in `firebase/firestore.rules`, so change the constant, the rule, and its test together, and never hardcode a `maxLength` number. Image URLs on posts and profiles must be in the owner's own folder in the app's Storage bucket (`isOwnStorageURL` in the rules). `copyPiece` (`src/utils/pieces.ts`) copies a piece's fields wherever a piece is copied (archive, fits, comments about a piece). Pieces on a post are `PostPiece`s: each has an `id` (`newPieceId`), and favorites and comments about a piece point at that id (`pieceId`), never at the piece's position in the list, since editing a post can shift positions. The rules match it with `hasPiece` (any position). New pieces get an id in `PostFields`; pieces saved before ids existed get one the next time their post is edited.

Security rules live in `firebase/firestore.rules` and `firebase/storage.rules`. They are the source of truth and are deployed with `npm run deploy:rules` (see Environment) — keep them in sync with any service-layer change to data shapes or write patterns.

Sign-up sends a verification email after creating the profile. Account info offers resend. ConfirmEmail checks the Firebase action against the route before applying the code on a button press. sendVerificationReceipt checks Auth and the original private mail document before queuing a single confirmation. The onEmailCreated trigger sends queued mail through Resend and records acceptance on the original document. The auth context refreshes `emailVerified` and the ID token on focus. Use `useUserAuth().requireVerification(action)` before restricted actions. The rules enforce verification for creating posts, comments, likes, follows, chats, messages, archive entries and fits.

## Coding Style & Naming

- Keep strict typing intact. Use PascalCase for components and their files (`PostCard.tsx`), camelCase for functions and variables, and `*.service.ts` for Firebase service modules.
- Prefer the CSS custom properties in `src/App.css` and the existing breakpoints over new values.
- Put new constants and types right below similar existing ones.
- Run `npm run lint` before committing.

### Comments & Readability

- Match the conversational wording and comment density in `PostFeed.tsx`, `Profile.tsx`, `functions/src/posts.ts` and `functions/test/posts.test.ts`. This applies to services, rules, CSS and tests too.
- Break code into sections by what each part does in the larger flow, separated by a blank line. Put a short comment directly above the section it explains. One or two lines usually suffice.
- Explain what related state holds, when data loads, how it's changed along the way and how the UI uses it. Call out why a guard, query, listener cleanup or trigger matters when the reason is easy to miss.
- Give every new security rule, data type and feature a brief comment in the same style as the ones around it.
- Skip obvious operations and avoid stacking comments.
- In tests, briefly explain what the fixture sets up, which action is under test and what the important assertions or waits confirm.

## Conventions

- Components are function components in `.tsx` files with a co-located `.css` file of the same name (plain CSS, no CSS modules). Bootstrap is imported globally in `main.tsx`. There is no component library (MUI was removed).
- A `Post` has `hasDetails` toggling whether its `pieces: PieceDetail[]` (name, price, size, materials) are rendered — post cards branch on this.
- Details are all or nothing per post. The Post page and the Edit post form share `PostFields` (the caption, the pieces and one "Include details" checkbox, saved as `hasDetails`). Checking it requires at least one detail on every piece (`getPiecesProblem` in `src/utils/pieces.ts`), and both forms save through `cleanPieces`. Older posts can still have blank pieces, so `PieceItem` leaves the chevron off those.
- The Post page shows the whole photo beside the form, uncropped like `PostOverlay` (the feed crops it, and by how much depends on the screen). At <= 900px they stack and the Post bar sticks to the bottom.
- Picked photos can be up to `PHOTO_MAX_MB` (`src/utils/limits.ts`). It's only checked in the app, since `storage.service.ts` compresses them below the Storage rules' caps.
- Pieces render through `PieceItem` everywhere (post cards, comments about a piece, the archive): with `actions` the name is a button opening a menu of them (post cards: Favorite/Comment; archive: Remove), without them it's plain text (comments about a piece are display only). A piece with details gets a chevron to show them. Popups use the shared `Modal` (backdrop, Escape and outside-click to close, scroll lock, `modal-button` footer buttons; modals can stack, and Escape only closes the top one). Two kinds:
  - **Form modals** (creating or editing something, like adding a piece or planning a fit): keep the header X and have no Cancel button; the footer holds the primary action (Save, Add).
  - **Confirmation modals** (asking the user to confirm an action, especially a destructive one, like deleting a fit): `size="sm"`, `showCloseButton={false}`, a short message, and a footer with exactly two choices, Cancel (plain `modal-button`) and the action (`modal-button-danger` when destructive, labeled with the verb, e.g. Delete). Escape and clicking outside still act as Cancel.
- Dropdown menus use `useMenu` (`src/utils/useMenu.ts`) for keyboard control and placement. Give the list `role="menu"`. The hook adds `menu-above` (`src/App.css`) when the menu would be cut off below and fits above.
- Your own posts get `PostMenu` (Edit/Delete): three lines next to the date on feed cards and left of the X in the post overlay. It owns the Edit post form (`EditPostOverlay`, caption and pieces; the photo can't be changed) and the delete confirmation; callers only render it when `post.uid` is the signed-in user's.
- Feedback: failed actions and successful updates go through `showAlert` (see Contexts above). Settings forms keep field-specific errors inline next to the field; their successes are alerts. Auth forms use `noValidate` and check fields themselves so the browser's validation bubbles never show.
- Logging goes through `src/utils/logger.ts`, never `console.*` directly: `logError(message, error, context?)` for real failures (always printed, and the one place to plug in error reporting later), `logDebug(...)` for dev-only logs. `context` is for small non-sensitive values like an ID; never pass a whole user object or a token.
- Loading states use `LoadingSpinner` (`src/components/LoadingSpinner.tsx`, optional `label`, `size` `'sm' | 'md'`) instead of plain "Loading..." text.

## Responsive Design

Breakpoints (mobile-first):
- Mobile: <= 500px (layout stacks; nav becomes floating icon-only buttons)
- Tablet: 501px–768px (side-by-side layout at 95vw)
- Desktop: > 768px
- Home only: the right side bar is hidden at <= 900px
- Chat: at <= 900px only one pane shows (the chat list on `/chat`, the open chat with a back button on `/chat/:username`), toggled by a `chat-thread-open` class
- StyleBoard: at <= 900px a Fits/Collection tab switch replaces the right side bar (one pane at a time), toggled by a `style-board-archive-open` class
- Settings: at <= 500px, `/settings` is a list of options and each section opens on its own screen with a back link, toggled by a `settings-section-open` class

CSS custom properties are defined in `src/App.css` under `:root` (colors including `--color-success`/`--color-warning` for alerts, typography, spacing, borders/radii, control sizes). Every button uses one of `--button-height-sm/md/lg` (20/32/44px) with the matching `--radius-button-sm/md/lg`. Text buttons grow on hover/click with `--scale-hover`/`--scale-active`, and only the navigation ones (the left side bar, and the top bar's profile button and its menu) also go bold while clicked; icon-only buttons instead grow the icon with `--scale-icon-sm/md/lg-hover/active`, picked by icon size (sm up to 20px, md 21–30px, lg bigger). Dropdown menu items use `--radius-menu-item`. The spacing scale is 5px-based to match the app's existing rhythm: --space-3xs (2px), --space-2xs (4px), --space-xs (5px), --space-sm (8px), --space-md (10px), --space-lg (15px), --space-xl (20px), --space-2xl (25px), --space-3xl (30px), --space-4xl (40px), --space-5xl (50px), --space-6xl (60px). Use these variables instead of hardcoded pixel values.

Media queries go in each component's co-located CSS file. Use `@media (max-width: 768px)` and `@media (max-width: 500px)`.

## Constraints

- Do not introduce new dependencies without asking first
- Do not touch functionality, Firebase service calls, or business logic — layout and styling only
- Do not convert CSS files to CSS modules or any other format
- Do not remove or rename existing CSS classes without confirming
- Bootstrap is globally imported — do not remove it, but prefer existing component CSS for layout work unless Bootstrap offers a better solution.
- Preserve all existing TypeScript types and component interfaces