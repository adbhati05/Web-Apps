# Archive

A social fashion app for posting outfits, breaking down the pieces in them, and interacting with other people's fits. Built with React 19, TypeScript, Vite, and Firebase.

**Status — Phase E is in end-to-end testing on FitLog Dev.** See [Currently in development](#currently-in-development) for the remaining checks.

---

## Features

### App behavior

- **Accounts.** Archive reserves a lowercase username before creating the Firebase Auth account and profile. Renaming updates the stored author name on posts, comments and replies. Open feeds, threads and notifications also pick up the new name and profile link without a refresh.
- **Account deletion.** After password confirmation, Archive removes the account, profile, private settings, style board, posts, images, comments, likes and follow relationships. Shared chats disappear for both participants. Copies of pieces saved on other people's style boards remain independent.
- **Posting.** Upload a photo, write a caption, and optionally attach details for each piece in the outfit (name, price, size, materials, date acquired). Images are compressed in the browser before upload, so a post photo lands at roughly 0.6 MB rather than a full-size camera file.
- **Home feed.** Posts load newest first in pages of ten. Click a piece to save it to your Style Board or comment on it. The chevron opens its details.
- **Post edits.** Owners can change the caption, pieces and details while keeping the original photo. Loaded feed cards and open post overlays reflect edits from another session. Renaming a piece updates its draft label. Removing it clears the attachment and any filter for that piece while keeping the draft text. Deleting the post removes the card and closes its overlay.
- **Keyboard navigation.** Tab shows a dark outline and stays inside the open dialog. Use the arrow keys in menus and Escape to dismiss the current menu, reply or dialog. Reduced motion skips drawer slides, button scaling and smooth scrolling to quoted messages.
- **Search.** Open the magnifying glass beside your profile to browse recent posts or search usernames, display names, captions and piece names. Search ignores case and matches the start of each word. Typing shows matching accounts below the field while the photo grid stays in place. Press Enter or choose Search posts to update the grid. Clear the field to return to recent posts. Results exclude blocked relationships in both directions.
- **Suggested accounts.** Above 900px, the Home sidebar suggests up to five accounts. Accounts followed by several people you follow appear first. Popular profiles fill any gaps. Following, blocking or deleting a suggested account frees up a spot for the next eligible account. Renames appear while Home is open.
- **Likes.** One like per user per post, toggled optimistically in the UI and reconciled with the server. The count is denormalized onto the post doc and kept honest by the security rules.
- **Comments.** Clicking the comment icon on a post opens an overlay with the photo on one side and the post info, a scrollable comment list, and a fixed comment box at the bottom of the other. Comments can be liked (same mechanics as post likes), edited by their author, and deleted by their author or by the post's owner. Comments are capped at 500 characters, both in the input and in the rules. A comment can also be about one specific piece: picking Comment from a piece's menu attaches the piece as a label inside the comment box, and the posted comment shows that piece above its text.
- **Filter comments by piece.** Choose a piece from All comments to see its threads. Switching filters leaves your draft alone. Only the Comment option on a piece attaches it to a draft. Removing the attachment or posting a comment keeps the current filter. Choose All comments to see every thread, including comments about removed pieces.
- **Replies.** Choosing Reply puts @username in the same comment box and focuses it. Posting the reply, removing the mention, or pressing Escape in the box brings back your unfinished comment and any attached piece. Closing the overlay clears both drafts. Expand a thread to read replies in pages of 20. Replies to other replies show the person’s current @username and stay at the same depth. The same like, edit, delete and length rules apply. Deleting a top-level comment removes its thread.
- **Profiles.** Open your profile or another account to see their photo, bio, counts and three-column post grid. Your own profile includes Edit profile and Style Board. Other profiles offer Follow, Message and a menu for blocking or unblocking. Accounts without a photo use a placeholder.
- **Following.** Click Followers or Following on any profile to see accounts in groups of 20, newest first. Click a photo or name to open the profile, or follow and unfollow directly from the list. Unfollowing removes the row from your own Following list. Search either list by username or display name, including accounts beyond the loaded pages. Clear the field to return to the list. Each follow is two mirrored docs (one under each user) plus both counters, written in one batch, and the rules won't accept any of the four writes without the others.
- **Chat.** One-to-one messages at `/chat` and `/chat/:username`, updating live for both people. The right sidebar lists your chats (newest first, unread ones bolded with a dot) and the people you follow you haven't messaged yet. Messages show as bubbles with timestamps on gaps, the other person's picture, and "Seen"/"Sent" under your latest message. Hovering a message lets you reply to it (with a quote of the original), and your own can be edited for 15 minutes after sending or unsent at any time.
- **Style board.** A private planning space at `/styleboard`. The Archive on the right holds pieces you've favorited from posts (credited to whoever posted them) and pieces you add yourself (with optional details). The board in the middle is a grid of planned fits: the big plus button opens a form where you pick pieces from your Archive for Headwear, Tops, Bottoms, Footwear, and Accessories, with an optional name (unnamed fits are labeled "Fit #1", "Fit #2", and so on). Clicking a fit opens it to edit or delete.
- **Piece photos.** Click a favorite’s thumbnail in the Archive, fit editor or saved fit to open the original outfit. Closing the post brings you back to your draft. Pieces from the same post share its photo. Personal pieces and pieces without an available photo keep their names and details.
- **Email verification.** Sign-up sends a verification link. Account info shows verification status and lets you resend the email. You can browse and edit your profile while unverified. Creating posts, comments, likes, follows, messages, archive pieces and fits requires verification.
- **Account emails.** Archive checks verification and email change links before asking you to confirm. Confirming sends a receipt to the verified address. Password reset opens `/reset-password`. Repeating a reset request for the same address within a minute in the same tab shows the remaining wait. Changing a password in Settings sends a security notice after the update succeeds.
- **Notifications.** The bell shows likes, comments, replies and follows under Today, This Week, This Month and Older. Weeks begin on Monday in your local time. Opening an item marks it read and keeps it in the drawer. Undoing the action or deleting the content removes the alert. Blocking clears activity between both accounts.
- **Unread messages.** The light blue Chat badge counts incoming messages across conversations, displaying 99+ above 99. Reading a chat on another device or unsending a message updates the count.
- **Notification settings.** Choose which social activity appears in the drawer and on connected browsers. Message alerts control browser push separately from the Chat badge. Browser alerts omit private text and stop on sign-out.
- **Privacy & safety.** Choose Everyone (default), People you follow, or Nobody for incoming messages in new and existing chats. Block someone from their profile to prevent messages and comments on your posts. Unblock from their profile or Settings. Blocking preserves follows and existing content.
- **Settings.** Account info covers credentials, verification and account deletion. Edit profile covers your photo, display name and bio. Notifications and Privacy & safety control alerts, messaging and blocked accounts. On mobile, each section opens on its own screen.
- **Feedback.** Alerts in the app's own style replace every browser alert, for both errors and successful updates. Loading states use a shared spinner, the app shows a loading page while it checks your sign-in, and unknown URLs or crashes get a styled error page.
- **Responsive layout.** At 900px and below, Chat shows one pane at a time and Style Board switches between Fits and Archive. At 768px and below, the comment overlay opens as a bottom sheet. Search and Style Board keep the photo above the comments. On phones, the sheet stays within the width of the main container.

---

## Pages

Signed-out visitors are redirected to login when opening a protected page. The sidebar links to Home, Style Board, Post, Profile and Chat. Notifications opens a drawer on the current page. The magnifying glass beside the profile menu opens Search.

| Route | Page | Access |
|---|---|---|
| `/` | Home feed and suggestions | Signed in |
| `/post` | Create a post | Signed in |
| `/search` | Browse photos or search accounts and posts | Signed in |
| `/profile`, `/profile/:username` | Your profile or another account | Signed in |
| `/chat`, `/chat/:username` | Conversations and messages | Signed in |
| `/styleboard` | Planned fits and archived pieces | Signed in |
| `/settings`, `/settings/:section` | Account, profile, notification and privacy settings | Signed in |
| `/login`, `/signup` | Sign in or register | Public |
| `/reset-password`, `/verify-email`, `/confirm-email-change` | Account email actions | Public |
| Any other path | Page not found | Public |

---

## Tech stack

| Layer | Choice |
|---|---|
| UI | React 19, TypeScript, plain CSS (one `.css` file next to each component) |
| Routing | React Router 7 (`createBrowserRouter`) |
| Build | Vite 6 with the SWC React plugin |
| Backend | Firebase Auth, Firestore, Storage, Cloud Functions and Cloud Messaging |
| Images | `browser-image-compression` |
| Styling helpers | Bootstrap and `react-icons` |
| Testing | Vitest and Firebase Local Emulator Suite |
| Lint | ESLint flat config with `typescript-eslint` and `react-hooks` |

Shared colors, typography, spacing, borders, radii, four button sizes, switches and keyboard focus styles live in `src/App.css`.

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
│   ├── src/scripts/         # One-time search backfill
│   └── test/                # Vitest tests against local Firebase services
├── eval/
│   ├── vitest.config.ts
│   └── tests/               # Firestore and Storage rules and client service tests
├── public/firebase-messaging-sw.js  # Background push and notification clicks
├── firebase.json / .firebaserc   # Firebase CLI config (stays at the root, where the CLI looks for it), points at firebase/
├── src/
│   ├── alerts/              # AlertContext: useAlert().showAlert(type, message), the app-wide alerts
│   ├── auth/                # UserAuthContext, ProtectedRoutes, Login/SignUp cards
│   ├── components/         # Shared UI, feature components and co-located CSS
│   ├── pages/               # One route-level screen per file, plus Loading and Error
│   ├── services/            # All Firebase access lives here; components never call Firestore/Storage directly
│   │   ├── auth.service.ts      # Sign-up/in/out, plus username/email/password changes and account deletion
│   │   ├── post.service.ts      # Posts, comments, replies and their likes
│   │   ├── storage.service.ts   # Image compression + upload
│   │   ├── profile.service.ts   # Live profiles, cached lookups and edits
│   │   ├── follow.service.ts    # Follow/unfollow, private blocks and paginated lists
│   │   ├── search.service.ts        # Account and post results, including follow list searches
│   │   ├── suggestion.service.ts    # Ranked suggestions with live profiles and exclusions
│   │   ├── notification.service.ts  # Inbox, read state, category switches and browser registrations
│   │   ├── settings.service.ts  # Private messaging preferences
│   │   ├── limits.service.ts    # Comment and message cooldowns
│   │   ├── chat.service.ts      # Live chats and messages (onSnapshot), send/edit/unsend, read state
│   │   ├── archive.service.ts   # Style board Archive: favorite a post's piece, add your own, remove (onSnapshot)
│   │   └── fit.service.ts       # Style board fits: create, edit, delete (onSnapshot)
│   ├── utils/
│   │   ├── useLiveDocuments.ts  # Live post and author subscriptions
│   │   ├── useDialog.ts / useMenu.ts  # Keyboard controls and focus handling
│   │   ├── validation.ts    # Username/email/password checks shared by sign-up and Settings
│   │   └── pieces.ts        # copyPiece, used wherever a piece is copied (archive, fits, comments)
│   ├── firebase.ts          # Firebase initialization from env vars
│   ├── routes.tsx
│   └── types.ts             # Shared interfaces for every Firestore document shape
├── CLAUDE.md / AGENTS.md    # Guidance for AI coding assistants working in this repo
└── planning/                # Local planning notes (gitignored)
```

Pages compose the UI and shared contexts provide the signed-in profile and alerts. Client services read and write Firebase data under security rules. Cloud Functions handle privileged requests and react to changes, including updating search entries and delivering email and push notifications.

---

## Data model

Timestamps are written with `serverTimestamp()` (the rules only accept the server's time), stored as Firestore `Timestamp`s, and converted to ISO strings as the services read them, so the app above the services only ever sees ISO strings.

```
accountSearch/{uid}                           Private username and display-name index
postSearch/{postId}                           Private caption and piece-name index
users/{uid}                                   UserInfo (carries followerCount + followingCount)
users/{uid}/followers/{followerUid}           Follow   doc ID = the follower's UID
users/{uid}/following/{followedUid}           Follow   doc ID = the followed user's UID
users/{uid}/private/settings                 Messaging audience and notification switches
users/{uid}/private/limits                   Last comment and message timestamps and paths
users/{uid}/blocked/{blockedUid}             Private block (uid, createdAt)
users/{uid}/archive/{pieceId}                 ArchivedPiece   private; doc ID = postId_pieceId for favorites
users/{uid}/fits/{fitId}                      Fit   private; optional name + five sections of pieces
users/{uid}/notifications/{id}                Recipient-only social activity and read state
users/{uid}/private/tokens                    Browser push registrations
mail/{id}                                     Private email queue and Resend acceptance status
emailLimits/{hash}                            Server-managed email cooldown
usernames/{username}                          { uid, username, createdAt }   create-only, enforces uniqueness
posts/{postId}                                Post (carries likeCount + commentCount)
posts/{postId}/likes/{uid}                    Like   doc ID = liker's UID
posts/{postId}/comments/{commentId}           Comment (carries likeCount and replyCount, plus a copy of the piece it's about, if any)
posts/{postId}/comments/{commentId}/likes/{uid}   Like
posts/{postId}/comments/{commentId}/replies/{replyId}   Reply with optional sibling target
posts/{postId}/comments/{commentId}/replies/{replyId}/likes/{uid}   Like
chats/{uidA_uidB}                             Chat   doc ID = the two UIDs sorted and joined; carries a lastMessage preview + lastRead map
chats/{chatId}/messages/{messageId}           Message (optional replyTo pointing at another message)
```

Likes, comments, follows and messages live in subcollections. Clients batch likes and follows with their counters. Firestore triggers count each thread’s replies and keep a post total that includes them, remove descendants after deletion and keep chat previews in sync with sends, edits and unsends. The message list can update before the preview arrives.

A piece keeps its ID across edits, even when two pieces have the same name. Favorites, saved fits and posted comments keep a copy of the piece details. A favorite’s thumbnail uses the original post photo while it is available. Removing an archived piece leaves saved fits intact.

Storage paths are `posts/{uid}/{timestamp}.jpg` and `profile/{uid}/{timestamp}.jpg`. Both are public-read, owner-only write, image-only, and size-capped.

---

## Security rules

Firestore and Storage rules control who can read or change data. When enabled, Firebase App Check also checks that requests come from the app without asking people to solve a CAPTCHA.

- Search indexes are private. The search function checks authentication, App Check and blocks in both directions before returning IDs. Follow-list searches also check membership.
- Each new comment, reply or message writes its path and server timestamp to the sender's private limits document in the same batch. The rules require a shared five-second cooldown for comments and replies and one second between messages across all posts and chats. A new chat preview requires its matching message.
- Everything is denied unless a `match` block allows it, and subcollections need their own nested blocks.
- Writes are split into `create` / `update` / `delete` with per-operation field validation. Multiple `allow update` cases are additive, so each one pins its own allowed field set with `diff().affectedKeys().hasOnly([...])`.
- Like counters are bound to the caller's own like doc via `exists()` / `existsAfter()`, so they can't drift.
- User docs are readable by any signed-in user, which is why they hold no email. Only the sign-up function creates profiles. Renaming has to claim the new name and release the old one in the same batch, and a username claim can only be released by a rename or an account deletion.
- Follows: each follow doc requires its mirror doc and its counter to move in the same batch, and you can't follow yourself.
- Chats: the chat ID has to equal the two participants' sorted UIDs, so the ID alone proves who's in it (which lets message reads skip a billed `get()` on the chat). Each participant can only set their own `lastRead` key. Messages can be edited by their sender for 15 minutes (checked against the server clock) and unsent at any time, and replies have to point at a real message in the same chat.
- Style board: the Archive and fits are owner-only for reads and writes. A favorite has to match the real post (same owner, matching piece ID and name, same details setting), and its fixed doc ID means the same piece can't be favorited twice. A comment about a piece is checked against the post the same way.
- Comment deletion is allowed for the author or the post owner (moderation). The post-owner check is ordered last because it costs a billed `get()`.

---

## Currently in development

Phase E adds searchable follow lists, suggested accounts, original outfit thumbnails, comment replies and filters, social notifications, keyboard navigation and global search. The development deployment is live. Remaining checks cover signed-in workflows, persistence after refresh, mobile interaction and browser push delivery.

---

## Roadmap

- Chat: a "typing..." indicator, loading older messages (only the latest 50 load now), message reactions, and deleting chats.
- Style board: let posters mark where each piece appears in the photo, a comment count per piece on post cards, and reordering fits.

---

## Known issues

- `npm run lint` reports three Fast Refresh warnings in the alert and authentication contexts.
- The upload field sometimes needs the image picked twice before the preview appears.
