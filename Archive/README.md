# Archive

A social fashion app for posting outfits, breaking down the pieces in them, and interacting with other people's fits. Built with React 19, TypeScript, Vite, and Firebase.

**Status: work in progress.** Posting, the home feed, likes, comments, profiles, following, chat, account settings, and the style board work end to end. A full app audit is next (see [Currently in development](#currently-in-development)).

---

## Features

### Working today

- **Accounts.** Archive reserves a lowercase username before creating the Firebase Auth account and profile. Renaming updates the stored author name on posts and comments.
- **Account deletion.** After password confirmation, Archive removes the account, profile, private settings, style board, posts, images, comments, likes and follow relationships. Shared chats disappear for both participants. Copies of pieces saved on other people's style boards remain independent.
- **Posting.** Upload a photo, write a caption, and optionally attach details for each piece in the outfit (name, price, size, materials, date acquired). Images are compressed in the browser before upload, so a post photo lands at roughly 0.6 MB rather than a full-size camera file.
- **Home feed.** Every post, newest first, in a single-column feed. Each piece of an outfit is listed under the caption: clicking its name opens a menu with Favorite (save it to your style board's Archive) and Comment (comment on that specific piece), and pieces with details have a chevron that shows them.
- **Likes.** One like per user per post, toggled optimistically in the UI and reconciled with the server. The count is denormalized onto the post doc and kept honest by the security rules.
- **Comments.** Clicking the comment icon on a post opens an overlay with the photo on one side and the post info, a comment box, and a scrollable comment list on the other. Comments can be liked (same mechanics as post likes), edited by their author, and deleted by their author or by the post's owner. Comments are capped at 500 characters, both in the input and in the rules. A comment can also be about one specific piece: picking Comment from a piece's menu attaches the piece as a label inside the comment box, and the posted comment shows that piece above its text.
- **Profiles.** An Instagram-style profile page at `/profile` (yours) and `/profile/:username` (anyone's): picture, username, post/follower/following counts, display name, bio, and a three-column grid of posts that open in the comment overlay. Your own profile has Edit profile and Styleboard buttons; anyone else's has Follow and Message. Every post, comment, and the top bar show the author's real picture and link to their profile.
- **Following.** Follow and unfollow from anyone's profile, updated optimistically. Each follow is two mirrored docs (one under each user) plus both counters, written in one batch, and the rules won't accept any of the four writes without the others.
- **Chat.** One-to-one messages at `/chat` and `/chat/:username`, updating live for both people. The right sidebar lists your chats (newest first, unread ones bolded with a dot) and the people you follow you haven't messaged yet. Messages show as bubbles with timestamps on gaps, the other person's picture, and "Seen"/"Sent" under your latest message. Hovering a message lets you reply to it (with a quote of the original), and your own can be edited for 15 minutes after sending or unsent at any time.
- **Style board.** A private planning space at `/styleboard`. The Archive on the right holds pieces you've favorited from posts (credited to whoever posted them) and pieces you add yourself (with optional details). The board in the middle is a grid of planned fits: the big plus button opens a form where you pick pieces from your Archive for Headwear, Tops, Bottoms, Footwear, and Accessories, with an optional name (unnamed fits are labeled "Fit #1", "Fit #2", and so on). Clicking a fit opens it to edit or delete.
- **Email verification.** Sign-up sends a verification link. Account info shows verification status and lets you resend the email. You can browse and edit your profile while unverified. Creating posts, comments, likes, follows, messages, archive pieces and fits requires verification.
- **Account emails.** Archive checks verification and email change links before asking you to confirm. Confirming sends a receipt to the verified address. Password reset opens `/reset-password`. Repeating a reset request for the same address within a minute in the same tab shows the remaining wait. Changing a password in Settings sends a security notice after the update succeeds.
- **Notifications.** Notifications below Chat opens a sliding sidebar with unread conversations. Select one to open the chat. Settings lets you opt into browser alerts separately. Alerts omit message text and open Chat. Signing out disconnects that browser.
- **Privacy & safety.** Choose Everyone (default), People you follow, or Nobody for incoming messages in new and existing chats. Block someone from their profile to prevent messages and comments on your posts. Unblock from their profile or Settings. Blocking preserves follows and existing content.
- **Settings.** Account info (change username, email via a verification link, or password; see when the account was created; delete the account after confirming your password) and Edit profile (picture, display name, bio). On mobile it works like Instagram's settings: a list of options, each opening its own screen.
- **Feedback.** Alerts in the app's own style replace every browser alert, for both errors and successful updates. Loading states use a shared spinner, the app shows a loading page while it checks your sign-in, and unknown URLs or crashes get a styled error page.
- **Responsive layout.** Desktop, tablet, and mobile layouts. The comment overlay switches from side-by-side to stacked below 768px and goes full-screen below 500px. Chat shows one pane at a time below 900px, and the style board switches between Fits and Archive with tabs below 900px.

### Present but not wired to UI yet

- Followers/following lists (`followService.getFollowers` / `getFollowing` exist, the counts aren't clickable yet).

---

## Pages

All routes except `/login`, `/signup`, `/reset-password`, `/verify-email`, `/confirm-email-change`, and the 404 sit behind `ProtectedRoutes`, which redirects signed-out users to the login page (and shows a loading page while it checks). The left sidebar links to Home, Style Board, Post, Profile, and Chat.

| Route | Page | State |
|---|---|---|
| `/` | Home: feed, comment overlay, right sidebar placeholder | Working |
| `/post` | Create a post | Working |
| `/profile`, `/profile/:username` | Profile: yours, or anyone's by username | Working |
| `/chat`, `/chat/:username` | Chat: your chats on the right, the open chat in the middle | Working |
| `/styleboard` | Style board: planned fits in the middle, your Archive of pieces on the right | Working |
| `/settings`, `/settings/:section` | Settings with Account info, Edit profile, Notifications and Privacy & safety | Working |
| `/login`, `/signup`, `/reset-password`, `/verify-email`, `/confirm-email-change` | Auth | Working |
| anything else | 404 page | Working |

---

## Tech stack

| Layer | Choice |
|---|---|
| UI | React 19, TypeScript, plain CSS (one `.css` file next to each component) |
| Routing | React Router 7 (`createBrowserRouter`) |
| Build | Vite 6 with the SWC React plugin |
| Backend | Firebase Auth, Firestore, Storage, Cloud Functions and Cloud Messaging |
| Images | `browser-image-compression` |
| Styling helpers | Bootstrap (globally imported), `react-icons`. `@mui/material` is still installed but no longer used (pieces stopped using its accordion). |
| Lint | ESLint flat config with `typescript-eslint` and `react-hooks` |

Design tokens (colors, type scale, a 5px-based spacing scale, radii, three button sizes with matching radii, hover scales for text buttons and for icons by icon size, and a shared radius for dropdown menu items) live as CSS custom properties in `src/App.css` and are used everywhere instead of hardcoded values.

---

## Project structure

```
Archive/
├── firebase/
│   ├── firestore.rules      # Firestore security rules
│   ├── storage.rules        # Storage security rules
│   └── firestore.indexes.json   # Composite index + field overrides the queries need
├── functions/
│   ├── src/                 # Callables, Firestore triggers and email templates
│   └── test/                # Vitest tests against local Firebase services
├── eval/
│   ├── vitest.config.ts
│   └── tests/               # Firestore and Storage security rules tests
├── firebase.json / .firebaserc   # Firebase CLI config (stays at the root, where the CLI looks for it), points at firebase/
├── src/
│   ├── alerts/              # AlertContext: useAlert().showAlert(type, message), the app-wide alerts
│   ├── auth/                # UserAuthContext, ProtectedRoutes, Login/SignUp cards
│   ├── components/          # Reusable UI: TopBar, sidebars, feed and post pieces, PieceItem, PostOverlay, Comment, profile pieces, settings forms, ChatList/ChatThread/MessageBubble, style board pieces (ArchiveSideBar, FitBoard, FitFormOverlay, AddPieceOverlay), Modal, AlertStack, LoadingSpinner
│   ├── pages/               # One route-level screen per file, plus Loading and Error
│   ├── services/            # All Firebase access lives here; components never call Firestore/Storage directly
│   │   ├── auth.service.ts      # Sign-up/in/out, plus username/email/password changes and account deletion
│   │   ├── post.service.ts      # Posts, likes, comments, comment likes
│   │   ├── storage.service.ts   # Image compression + upload
│   │   ├── profile.service.ts   # Profile lookups (cached) and profile edits
│   │   ├── follow.service.ts    # Follow/unfollow, private blocks and paginated lists
│   │   ├── settings.service.ts  # Private messaging preferences
│   │   ├── limits.service.ts    # Comment and message cooldowns
│   │   ├── chat.service.ts      # Live chats and messages (onSnapshot), send/edit/unsend, read state
│   │   ├── archive.service.ts   # Style board Archive: favorite a post's piece, add your own, remove (onSnapshot)
│   │   └── fit.service.ts       # Style board fits: create, edit, delete (onSnapshot)
│   ├── utils/
│   │   ├── validation.ts    # Username/email/password checks shared by sign-up and Settings
│   │   └── pieces.ts        # copyPiece, used wherever a piece is copied (archive, fits, comments)
│   ├── firebase.ts          # Firebase initialization from env vars
│   ├── routes.tsx
│   └── types.ts             # Shared interfaces for every Firestore document shape
├── CLAUDE.md / AGENTS.md    # Guidance for AI coding assistants working in this repo
└── planning/                # Local planning notes (gitignored)
```

The app is three layers: pages and routing on top, the contexts in the middle (`useUserAuth()` gives any component the Firebase user, their profile doc, and sign-in/out; `useAlert()` shows alerts), and the service objects at the bottom.

---

## Data model

Timestamps are written with `serverTimestamp()` (the rules only accept the server's time), stored as Firestore `Timestamp`s, and converted to ISO strings as the services read them, so the app above the services only ever sees ISO strings.

```
users/{uid}                                   UserInfo (carries followerCount + followingCount)
users/{uid}/followers/{followerUid}           Follow   doc ID = the follower's UID
users/{uid}/following/{followedUid}           Follow   doc ID = the followed user's UID
users/{uid}/private/settings                 PrivateSettings (whoCanMessage)
users/{uid}/private/limits                   Last comment and message timestamps and paths
users/{uid}/blocked/{blockedUid}             Private block (uid, createdAt)
users/{uid}/archive/{pieceId}                 ArchivedPiece   private; doc ID = postId_pieceIndex for favorites
users/{uid}/fits/{fitId}                      Fit   private; optional name + five sections of pieces
users/{uid}/private/tokens                    Browser push registrations
mail/{id}                                     Private email queue and Resend acceptance status
emailLimits/{hash}                            Server-managed email cooldown
usernames/{username}                          { uid, username, createdAt }   create-only, enforces uniqueness
posts/{postId}                                Post (carries likeCount + commentCount)
posts/{postId}/likes/{uid}                    Like   doc ID = liker's UID
posts/{postId}/comments/{commentId}           Comment (carries its own likeCount, plus a copy of the piece it's about, if any)
posts/{postId}/comments/{commentId}/likes/{uid}   Like
chats/{uidA_uidB}                             Chat   doc ID = the two UIDs sorted and joined; carries a lastMessage preview + lastRead map
chats/{chatId}/messages/{messageId}           Message (optional replyTo pointing at another message)
```

Likes, comments, follows and messages live in subcollections. Clients batch likes and follows with their counters. Firestore triggers recount comments, remove descendants after deletion and keep chat previews in sync with sends, edits and unsends. The message list can update before the preview arrives.

Pieces are copied rather than linked wherever they go (the Archive, fits, comments about a piece), so nothing breaks if a post changes or is deleted, and fits keep their pieces even after they're removed from the Archive.

Storage paths are `posts/{uid}/{timestamp}.jpg` and `profile/{uid}/{timestamp}.jpg`. Both are public-read, owner-only write, image-only, and size-capped.

---

## Security rules

Firestore and Storage rules control who can read or change data. When enabled, Firebase App Check also checks that requests come from the app without asking people to solve a CAPTCHA.

Highlights:

- Each new comment or message writes its path and server timestamp to the sender's private limits document in the same batch. The rules require five seconds between comments and one second between messages across all posts and chats. A new chat preview requires its matching message.
- Everything is denied unless a `match` block allows it, and subcollections need their own nested blocks.
- Writes are split into `create` / `update` / `delete` with per-operation field validation. Multiple `allow update` cases are additive, so each one pins its own allowed field set with `diff().affectedKeys().hasOnly([...])`.
- Like counters are bound to the caller's own like doc via `exists()` / `existsAfter()`, so they can't drift.
- User docs are readable by any signed-in user, which is why they hold no email. Only the sign-up function creates profiles. Renaming has to claim the new name and release the old one in the same batch, and a username claim can only be released by a rename or an account deletion.
- Follows: each follow doc requires its mirror doc and its counter to move in the same batch, and you can't follow yourself.
- Chats: the chat ID has to equal the two participants' sorted UIDs, so the ID alone proves who's in it (which lets message reads skip a billed `get()` on the chat). Each participant can only set their own `lastRead` key. Messages can be edited by their sender for 15 minutes (checked against the server clock) and unsent at any time, and replies have to point at a real message in the same chat.
- Style board: the Archive and fits are owner-only for reads and writes. A favorite has to match the real post (same owner, same piece name at that position, same details setting), and its fixed doc ID means the same piece can't be favorited twice. A comment about a piece is checked against the post the same way.
- Comment deletion is allowed for the author or the post owner (moderation). The post-owner check is ordered last because it costs a billed `get()`.

---

## Currently in development

**Phase D** adds backend cleanup, account operations, authentication emails and browser alerts. Live use requires the matching service deployment.

The baseline is in place: profiles, following, chat, settings, and now the style board, with its Archive of favorited and personal pieces, planned fits, and comments on specific pieces.

---

## Roadmap

- Followers/following lists (clicking the counts on a profile).
- Chat: a "typing..." indicator, loading older messages (only the latest 50 load now), message reactions, and deleting chats.
- Feed pagination and a single collection-group query for "which of these did I like" instead of one read per post. Search, with pagination.
- Comment replies, shown under each comment in an accordion.
- Style board: pictures for pieces (starting with the post's photo on favorites, then letting posters mark where each piece is in their photo), a comment count per piece on post cards, and reordering fits.

---

## Known issues

- `npm run lint` reports three Fast Refresh warnings in the alert and authentication contexts.
- The upload field sometimes needs the image picked twice before the preview appears.
