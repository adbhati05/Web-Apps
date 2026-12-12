// Rules for the style board: users/{uid}/archive/{pieceId} and users/{uid}/fits/{fitId}.
import { describe, it, beforeAll, beforeEach, afterAll } from 'vitest';
import { assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, deleteField } from 'firebase/firestore';
import { startEnv, clearAll, stopEnv, as, unverified, seed, now, minutesAgo, seedPost } from './helpers';

beforeAll(startEnv);
beforeEach(clearAll);
afterAll(stopEnv);

// bob owns post p1, which has one detailed piece (id jacket1). alice is the one building her style board.
const jacket = { name: 'Black Denim Jacket', price: '$80', size: 'M', materials: 'Denim', dateAcquired: '' };
const pieces = [{ id: 'jacket1', ...jacket }];
beforeEach(() => seedPost('p1', 'bob', { pieces, hasDetails: true }));

// Mirrors archiveService.favoritePiece: a copy of bob's piece (its fields, without the id), under the ID p1_jacket1.
const favorite = (extra: Record<string, unknown> = {}) => ({
    ...jacket, hasDetails: true, source: 'favorite', fromUid: 'bob', fromUsername: 'bob', postId: 'p1', pieceId: 'jacket1', createdAt: now(), ...extra,
});

// Mirrors archiveService.addOwnPiece.
const ownPiece = (extra: Record<string, unknown> = {}) => ({
    name: 'White Sneakers', hasDetails: false, source: 'own', fromUid: 'alice', fromUsername: 'alice', createdAt: now(), ...extra,
});

// Mirrors fitService.createFit.
const fit = (extra: Record<string, unknown> = {}) => ({
    name: 'Date night',
    sections: { headwear: [], tops: [{ archiveId: 'p1_jacket1', ...jacket, hasDetails: true, fromUsername: 'bob' }], bottoms: [], footwear: [], accessories: [] },
    createdAt: now(),
    ...extra,
});

describe('archive: favorites', () => {
    it('you can favorite a piece from a post into your own archive', () =>
        assertSucceeds(setDoc(doc(as('alice'), 'users/alice/archive/p1_jacket1'), favorite())));

    it('cannot favorite into someone else\'s archive', () =>
        assertFails(setDoc(doc(as('carol'), 'users/alice/archive/p1_jacket1'), favorite())));

    it('the doc ID has to be postId_pieceId', () =>
        assertFails(setDoc(doc(as('alice'), 'users/alice/archive/random'), favorite())));

    it('the piece name has to match the post', () =>
        assertFails(setDoc(doc(as('alice'), 'users/alice/archive/p1_jacket1'), favorite({ name: 'Fake Jacket' }))));

    it('it has to credit the post\'s real owner', () =>
        assertFails(setDoc(doc(as('alice'), 'users/alice/archive/p1_jacket1'), favorite({ fromUid: 'carol' }))));

    it('the piece id has to exist on the post', () =>
        assertFails(setDoc(doc(as('alice'), 'users/alice/archive/p1_missing1'), favorite({ pieceId: 'missing1' }))));

    // Same reason as comments about a piece: the piece is matched by id wherever it sits, so an edit that shifts it doesn't stop it from being favorited.
    it('the piece is found by id at any position (after an edit shifted it)', async () => {
        await seedPost('p1', 'bob', { pieces: [{ id: 'shirt1', name: 'Shirt' }, ...pieces], hasDetails: true });
        await assertSucceeds(setDoc(doc(as('alice'), 'users/alice/archive/p1_jacket1'), favorite()));
    });

    it('a piece without an id (an older post) cannot be favorited', async () => {
        await seedPost('p1', 'bob', { pieces: [jacket], hasDetails: true });
        await assertFails(setDoc(doc(as('alice'), 'users/alice/archive/p1_jacket1'), favorite()));
    });

    // A favorite as the app saved them before piece ids (doc ID postId_pieceIndex, pieceIndex instead of pieceId). The SDK rejects undefined values, so pieceId is left out rather than set to undefined.
    it('the old postId_pieceIndex shape is no longer accepted', () => {
        const oldFavorite: Record<string, unknown> = { ...favorite(), pieceIndex: 0 };
        delete oldFavorite.pieceId;
        return assertFails(setDoc(doc(as('alice'), 'users/alice/archive/p1_0'), oldFavorite));
    });

    it('cannot favorite the same piece twice (an existing doc can\'t be overwritten)', async () => {
        await seed(db => setDoc(doc(db, 'users/alice/archive/p1_jacket1'), favorite()));
        await assertFails(setDoc(doc(as('alice'), 'users/alice/archive/p1_jacket1'), favorite()));
    });
});

describe('archive: your own pieces', () => {
    it('you can add your own piece', () =>
        assertSucceeds(setDoc(doc(as('alice'), 'users/alice/archive/own1'), ownPiece())));

    it('your own piece has to say it\'s from you', () =>
        assertFails(setDoc(doc(as('alice'), 'users/alice/archive/own1'), ownPiece({ fromUid: 'bob' }))));

    it('your own piece cannot claim to come from a post', () =>
        assertFails(setDoc(doc(as('alice'), 'users/alice/archive/own1'), ownPiece({ postId: 'p1' }))));

    it('the name cannot be empty or over 100 characters', async () => {
        await assertFails(setDoc(doc(as('alice'), 'users/alice/archive/own1'), ownPiece({ name: '' })));
        await assertFails(setDoc(doc(as('alice'), 'users/alice/archive/own2'), ownPiece({ name: 'x'.repeat(101) })));
    });

    it('details are capped at 100 characters', () =>
        assertFails(setDoc(doc(as('alice'), 'users/alice/archive/own1'), ownPiece({ hasDetails: true, price: 'x'.repeat(101) }))));

    // The archive is sorted newest first, so a future date would pin a piece to the top.
    it('createdAt has to be the server\'s time (own pieces or favorites)', async () => {
        await assertFails(setDoc(doc(as('alice'), 'users/alice/archive/own1'), ownPiece({ createdAt: minutesAgo(-60) })));
        await assertFails(setDoc(doc(as('alice'), 'users/alice/archive/p1_0'), favorite({ createdAt: minutesAgo(-60) })));
    });
});

describe('archive: reading, editing, removing', () => {
    beforeEach(() => seed(db => setDoc(doc(db, 'users/alice/archive/own1'), ownPiece())));

    it('the owner can read their archive', () =>
        assertSucceeds(getDocs(collection(as('alice'), 'users/alice/archive'))));

    it('nobody else can read it (the style board is private)', async () => {
        await assertFails(getDocs(collection(as('bob'), 'users/alice/archive')));
        await assertFails(getDoc(doc(as('bob'), 'users/alice/archive/own1')));
    });

    it('archived pieces cannot be edited', () =>
        assertFails(updateDoc(doc(as('alice'), 'users/alice/archive/own1'), { name: 'Black Sneakers' })));

    it('the owner can remove a piece, others cannot', async () => {
        await assertFails(deleteDoc(doc(as('bob'), 'users/alice/archive/own1')));
        await assertSucceeds(deleteDoc(doc(as('alice'), 'users/alice/archive/own1')));
    });
});

describe('fits', () => {
    it('you can plan a fit on your own board', () =>
        assertSucceeds(setDoc(doc(as('alice'), 'users/alice/fits/f1'), fit())));

    it('the name is optional', () => {
        // Same fit with the name left out entirely (fitService.createFit skips the field when there's no name).
        const unnamed: Record<string, unknown> = fit();
        delete unnamed.name;
        return assertSucceeds(setDoc(doc(as('alice'), 'users/alice/fits/f1'), unnamed));
    });

    it('the name is capped at 40 characters', () =>
        assertFails(setDoc(doc(as('alice'), 'users/alice/fits/f1'), fit({ name: 'x'.repeat(41) }))));

    it('sections can only be the five parts of an outfit', () =>
        assertFails(setDoc(doc(as('alice'), 'users/alice/fits/f1'), fit({ sections: { ...fit().sections, outerwear: [] } }))));

    // A fit's spot on the board comes from createdAt, so a client-chosen date could move it anywhere on the board.
    it('createdAt has to be the server\'s time', () =>
        assertFails(setDoc(doc(as('alice'), 'users/alice/fits/f1'), fit({ createdAt: minutesAgo(-60) }))));

    it('a section holds at most 10 pieces', () =>
        assertFails(setDoc(doc(as('alice'), 'users/alice/fits/f1'), fit({ sections: { ...fit().sections, accessories: Array(11).fill(fit().sections.tops[0]) } }))));

    it('cannot plan a fit on someone else\'s board, or read theirs', async () => {
        await assertFails(setDoc(doc(as('bob'), 'users/alice/fits/f1'), fit()));
        await seed(db => setDoc(doc(db, 'users/alice/fits/f1'), fit()));
        await assertFails(getDocs(collection(as('bob'), 'users/alice/fits')));
    });

    // Mirrors fitService.updateFit, which only sends what changes (createdAt is left as stored, since it decides the fit's spot on the board).
    it('the owner can edit a fit, but createdAt stays frozen and updatedAt is required', async () => {
        await seed(db => setDoc(doc(db, 'users/alice/fits/f1'), fit({ createdAt: minutesAgo(10) })));
        const fitRef = doc(as('alice'), 'users/alice/fits/f1');
        await assertSucceeds(updateDoc(fitRef, { name: 'Brunch', updatedAt: now() }));
        await assertFails(updateDoc(fitRef, { name: 'Brunch' }));
        await assertFails(updateDoc(fitRef, { name: 'Brunch', updatedAt: minutesAgo(-60) }));
        await assertFails(updateDoc(fitRef, { createdAt: minutesAgo(60), updatedAt: now() }));
    });

    // Clearing the name in the fit form removes the field (deleteField), so the fit goes back to its "Fit #n" label.
    it('the owner can clear a fit\'s name', async () => {
        await seed(db => setDoc(doc(db, 'users/alice/fits/f1'), fit({ name: 'Brunch', createdAt: minutesAgo(10) })));
        await assertSucceeds(updateDoc(doc(as('alice'), 'users/alice/fits/f1'), { name: deleteField(), updatedAt: now() }));
    });

    it('the owner can delete a fit, others cannot', async () => {
        await seed(db => setDoc(doc(db, 'users/alice/fits/f1'), fit()));
        await assertFails(deleteDoc(doc(as('bob'), 'users/alice/fits/f1')));
        await assertSucceeds(deleteDoc(doc(as('alice'), 'users/alice/fits/f1')));
    });
});

it('an unverified account can browse but cannot add pieces or fits', async () => {
    const db = unverified('alice');
    await assertSucceeds(getDocs(collection(db, 'users/alice/archive')));
    await assertFails(setDoc(doc(db, 'users/alice/archive/a1'), ownPiece()));
    await assertFails(setDoc(doc(db, 'users/alice/fits/f1'), fit()));
});
