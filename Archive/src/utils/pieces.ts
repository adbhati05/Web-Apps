// Shared helpers for copying a piece (PieceDetail) somewhere else: into the archive, into a fit, or onto a comment about a piece.
import type { ArchivedPiece, FitPiece, PieceDetail, Post, PostPiece } from '../types';

// Makes the id for a new piece on a post (see PostPiece in src/types.ts). It only has to be unique among one post's pieces (8 at most), so 12 random letters/digits are plenty.
// randomUUID's dashes are removed since the rules only accept letters and digits (isPieceId in firebase/firestore.rules).
export function newPieceId(): string {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 12);
}

// A blank piece for the post and edit forms. It has all five fields (empty strings for details that weren't filled in), so every saved piece has the same shape, plus a new id.
export const emptyPiece = (): PostPiece => ({ id: newPieceId(), name: '', price: '', size: '', materials: '', dateAcquired: '' });

// The details someone actually filled in, in the order PieceItem lists them. The post and edit forms use this to check that every piece on a detailed post has at least one.
export const getFilledDetails = (piece: PieceDetail): string[] =>
    [piece.price, piece.size, piece.materials, piece.dateAcquired].map(value => (value ?? '').trim()).filter(Boolean);

// What the pieces still need before a post can be saved, or null if they're ready. Both forms show this next to their button.
export function getPiecesProblem(pieces: PieceDetail[], detailsEnabled: boolean): string | null {
    if (pieces.some(({ name }) => !name.trim())) return 'Name every piece';
    if (detailsEnabled && pieces.some(piece => !getFilledDetails(piece).length)) return 'Add a detail to every piece';
    return null;
}

// Gets a form's pieces ready to save. With details off they're saved blank, so hidden ones don't come back if details are turned on later.
// Each piece keeps its id either way, which is how a favorite or comment still finds it after other pieces are removed.
export function cleanPieces(pieces: PostPiece[], detailsEnabled: boolean): PostPiece[] {
    const detail = (value?: string) => detailsEnabled ? (value ?? '').trim() : '';

    return pieces.map(piece => ({
        id: piece.id,
        name: piece.name.trim(),
        price: detail(piece.price),
        size: detail(piece.size),
        materials: detail(piece.materials),
        dateAcquired: detail(piece.dateAcquired),
    }));
}

// Copies just a piece's own fields. A piece without details only keeps its name, since posts store empty strings for the details even when details are off, and those shouldn't follow the piece around.
// Missing details become empty strings, so every copy has the same shape (which keeps the security rules' field checks simple).
export function copyPiece(piece: PieceDetail, hasDetails: boolean): PieceDetail {
    if (!hasDetails) return { name: piece.name };

    return {
        name: piece.name,
        price: piece.price ?? '',
        size: piece.size ?? '',
        materials: piece.materials ?? '',
        dateAcquired: piece.dateAcquired ?? '',
    };
}

// Favorites are saved copies. Show the post's current name and details over them so an edit reaches the board without rewriting anyone's private docs.
// Your own pieces have no post. If the post or the piece is gone, the saved copy is all that's left.
export function getCurrentPiece<T extends ArchivedPiece | FitPiece>(piece: T, post?: Post | null): T {
    // Both kinds of copy hold the favorite's postId_pieceId, which finds the right piece even after its position changes.
    const favoriteId = 'archiveId' in piece ? piece.archiveId : piece.id;
    const current = post?.pieces.find(({ id }) => id && `${post.id}_${id}` === favoriteId);
    if (!post || !current) return piece;

    return { ...piece, ...copyPiece(current, post.hasDetails), hasDetails: post.hasDetails };
}
