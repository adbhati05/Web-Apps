/// <reference types="vite/client" />
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { collection, deleteDoc, doc, getDocs, updateDoc, type Firestore } from 'firebase/firestore';
import { as, clearAll, seed, seedPost, startEnv, stopEnv } from './helpers';
import { archiveService } from '../../src/services/archive.service';
import { copyFitPiece, emptySections, fitService } from '../../src/services/fit.service';
import { getCurrentPiece } from '../../src/utils/pieces';
import type { ArchivedPiece, Post } from '../../src/types';

// Two pieces from the same outfit share a photo. Alice saves them from Bob's post.
let client: Firestore;
vi.mock('../../src/firebase', () => ({ get db() { return client; } }));

const pieces = [{ id: 'shirt1', name: 'Shirt' }, { id: 'boots1', name: 'Boots' }];

beforeAll(startEnv);
afterAll(stopEnv);

beforeEach(async () => {
    await clearAll();
    client = as('alice');
    await seedPost('outfit', 'bob', { pieces });
});

it('keeps the shared photo live until the last piece leaves the board', async () => {
    // Mount the shirt and boots separately, the way two rows on the board would subscribe to the same outfit.
    const shirt = vi.fn();
    const boots = vi.fn();
    const stopShirt = archiveService.subscribeToSource('outfit', shirt);
    const stopBoots = archiveService.subscribeToSource('outfit', boots);

    try {
        // Both rows should receive the same post, even when they mount before Firestore responds.
        await vi.waitFor(() => expect(shirt).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'outfit' })));
        const original = shirt.mock.lastCall![0];
        expect(boots.mock.lastCall![0]).toBe(original);

        // Removing the first row shouldn't stop the remaining one from seeing the deletion.
        stopShirt();
        await seed(db => deleteDoc(doc(db, 'posts/outfit')));

        // Only the boots should receive the deletion. The shirt stopped listening before the post was removed.
        await vi.waitFor(() => expect(boots).toHaveBeenLastCalledWith(null));
        expect(shirt.mock.lastCall![0]).toBe(original);
    } finally {
        stopShirt();
        stopBoots();
    }
});

it('keeps the source ID in a saved fit after removing the favorite without copying its image URL', async () => {
    // Load the original outfit first so the favorite is made from the same post the thumbnail opens.
    let original: Post | null = null;
    const stop = archiveService.subscribeToSource('outfit', post => { original = post; });

    try {
        await vi.waitFor(() => expect(original).toBeTruthy());
        await archiveService.favoritePiece('alice', original!, pieces[0], 'bob');
    } finally {
        stop();
    }

    // Pick the real archive entry, save the fit and remove the piece from the archive.
    const favorite = (await getDocs(collection(client, 'users/alice/archive'))).docs[0];
    const piece = copyFitPiece({ ...favorite.data(), id: favorite.id } as ArchivedPiece);
    await fitService.createFit('alice', 'Weekend', { ...emptySections(), tops: [piece] });
    await archiveService.removePiece('alice', favorite.id);

    // Read the saved fit back after removing the favorite. It should still know which post to open.
    const fit = (await getDocs(collection(client, 'users/alice/fits'))).docs[0];
    expect(fit.get('sections.tops')[0]).toEqual({
        archiveId: 'outfit_shirt1', name: 'Shirt', fromUsername: 'bob', hasDetails: false, postId: 'outfit'
    });
});

it('shows edits to a favorited piece on the board and keeps the saved copy once it is gone', async () => {
    let post: Post | null = null;
    const stop = archiveService.subscribeToSource('outfit', value => { post = value; });

    try {
        // Favorite the shirt, then plan a fit with it so there are two saved copies.
        await vi.waitFor(() => expect(post).toBeTruthy());
        await archiveService.favoritePiece('alice', post!, pieces[0], 'bob');
        const saved = (await getDocs(collection(client, 'users/alice/archive'))).docs[0];
        const favorite = { ...saved.data(), id: saved.id } as ArchivedPiece;
        const fitPiece = copyFitPiece(favorite);

        // Bob renames the shirt, adds details and moves it below the boots.
        const renamed = { id: 'shirt1', name: 'Linen Shirt', price: '$40', size: 'M', materials: '', dateAcquired: '' };
        await seed(db => updateDoc(doc(db, 'posts/outfit'), { pieces: [pieces[1], renamed], hasDetails: true }));

        // Both copies follow the piece by its ID, and keep their own fields like where the favorite came from.
        await vi.waitFor(() => expect(post!.hasDetails).toBe(true));
        const current = { name: 'Linen Shirt', price: '$40', size: 'M', hasDetails: true, fromUsername: 'bob' };
        expect(getCurrentPiece(favorite, post)).toMatchObject({ ...current, id: 'outfit_shirt1', source: 'favorite' });
        expect(getCurrentPiece(fitPiece, post)).toMatchObject({ ...current, archiveId: 'outfit_shirt1' });

        // Taking the shirt off the post, or deleting the post, falls back to what Alice saved.
        await seed(db => updateDoc(doc(db, 'posts/outfit'), { pieces: [pieces[1]] }));
        await vi.waitFor(() => expect(post!.pieces).toHaveLength(1));
        expect(getCurrentPiece(favorite, post)).toBe(favorite);
        expect(getCurrentPiece(fitPiece, null)).toBe(fitPiece);
    } finally {
        stop();
    }
});

it('keeps personal pieces and older favorites without a source text-only', () => {
    // Start with just the fields that were available before the board showed photos.
    const piece = {
        id: 'old', name: 'Hat', hasDetails: false, fromUid: 'alice', fromUsername: 'alice', createdAt: ''
    };

    // Missing fields stay out of the write entirely since Firestore rejects undefined values.
    expect(copyFitPiece({ ...piece, source: 'own' })).not.toHaveProperty('postId');
    expect(copyFitPiece({ ...piece, source: 'favorite' })).not.toHaveProperty('postId');
});
