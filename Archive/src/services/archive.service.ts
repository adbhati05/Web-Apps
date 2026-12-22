// This will include all Firebase functionality for the style board's archive: the pieces a user has favorited from posts or added themselves (users/{uid}/archive).
// The archive is private (only its owner can read or write it, see the archive rules), and like chats it uses an onSnapshot listener, so the archive side bar updates on its own when a piece is added or removed.
import { collection, doc, getDoc, setDoc, deleteDoc, onSnapshot, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase';
import { logError } from '../utils/logger';
import { copyPiece } from '../utils/pieces';
import { docData } from '../utils/timestamps';
import type { ArchivedPiece, PieceDetail, Post, PostPiece } from '../types';

// The same outfit can appear in several fits and in the archive at once.
// Share one listener per post until the last thumbnail leaves the board.
type PhotoListener = (post: Post | null) => void;
const sources = new Map<string, { post: Post | null, listeners: Set<PhotoListener>, stop: () => void }>();

export const archiveService = {
    subscribeToSource(postId: string, onChange: PhotoListener): () => void {
        let source = sources.get(postId);

        if (!source) {
            const listeners = new Set<PhotoListener>();

            // Ignore a late snapshot if the board already reopened with a new listener.
            const update = (post: Post | null) => {
                const current = sources.get(postId);
                if (!current || current.listeners !== listeners) return;

                current.post = post;
                listeners.forEach(listener => listener(post));
            };

            // The saved piece stays readable even if its post was deleted or can't be loaded.
            const stop = onSnapshot(doc(db, 'posts', postId), snapshot => {
                update(snapshot.exists() ? { ...docData(snapshot), id: postId } as Post : null);
            }, error => {
                logError("Couldn't load a piece's original post:", error);
                update(null);
            });

            source = { post: null, listeners, stop };
            sources.set(postId, source);
        }

        // A fit opened after the archive loads can show the same post right away.
        source.listeners.add(onChange);
        onChange(source.post);

        // Closing a picker should leave the archive and any other fits subscribed.
        return () => {
            if (!source.listeners.delete(onChange)) return;
            if (!source.listeners.size) {
                source.stop();
                sources.delete(postId);
            }
        };
    },

    // Builds the archive doc ID for a favorited piece: the post's ID and the piece's id joined with an underscore.
    // Since an existing doc can't be overwritten (the rules only allow creating archive docs), this is what stops the same piece from being favorited twice. Using the piece's id (not its position) keeps that true after the post is edited.
    getFavoriteId(postId: string, pieceId: string): string {
        return `${postId}_${pieceId}`;
    },

    // Listens to the user's archive and calls onChange with every piece (newest first) whenever it changes. Returns the unsubscribe function, which the page has to call in its useEffect cleanup.
    subscribeToArchive(uid: string, onChange: (pieces: ArchivedPiece[]) => void, onError: (error: Error) => void): () => void {
        return onSnapshot(collection(db, "users", uid, "archive"), (snapshot) => {
            const pieces = snapshot.docs.map(doc => ({ id: doc.id, ...docData(doc) } as ArchivedPiece));

            // ISO strings sort correctly as plain strings, same as the chat list.
            pieces.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
            onChange(pieces);
        }, onError);
    },

    // Favorites one of a post's pieces into the user's archive. Returns false (without writing anything) if that piece is already there, so the UI can say so instead of showing an error.
    // fromUsername is the post owner's current username (the feed has it from the author lookup), which is what the archive shows under the piece's name.
    // piece is the post's piece being favorited. Pieces saved before ids existed can't be favorited until their post is edited (which gives them one), so that case throws like any other failed save.
    async favoritePiece(myUid: string, post: Post, piece: PostPiece, fromUsername: string): Promise<boolean> {
        if (!piece.id) throw new Error("This piece has no id yet.");

        const pieceRef = doc(db, "users", myUid, "archive", this.getFavoriteId(post.id, piece.id));
        if ((await getDoc(pieceRef)).exists()) return false;

        // The rules check this copy against the real post (same owner, a piece with this id and name, same details setting).
        await setDoc(pieceRef, {
            ...copyPiece(piece, post.hasDetails),
            hasDetails: post.hasDetails,
            source: 'favorite',
            fromUid: post.uid,
            fromUsername,
            postId: post.id,
            pieceId: piece.id,
            createdAt: serverTimestamp()
        });
        return true;
    },

    // Adds one of the user's own pieces to their archive (from the Add piece overlay in the archive side bar). The user is the owner, so the piece is "from" them.
    async addOwnPiece(myUid: string, myUsername: string, piece: PieceDetail, hasDetails: boolean): Promise<void> {
        await setDoc(doc(collection(db, "users", myUid, "archive")), { // Auto-generated ID.
            ...copyPiece(piece, hasDetails),
            hasDetails,
            source: 'own',
            fromUid: myUid,
            fromUsername: myUsername,
            createdAt: serverTimestamp()
        });
    },

    // Removes a piece from the user's archive. Fits that already use it keep their own copy, so they don't change.
    async removePiece(myUid: string, pieceId: string): Promise<void> {
        await deleteDoc(doc(db, "users", myUid, "archive", pieceId));
    }
};
