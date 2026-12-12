import './PostFeed.css';
import PostCard from './PostCard';
import PostMenu from './PostMenu';
import LoadingSpinner from './LoadingSpinner';
import { postService, type PostCursor } from '../services/post.service';
import { profileService } from '../services/profile.service';
import { archiveService } from '../services/archive.service';
import { useAlert } from '../alerts/AlertContext';
import { useSignedInUser, useUserAuth } from '../auth/UserAuthContext';
import { useState, useEffect, useCallback, useRef } from 'react';
import type { Post, UserInfo } from '../types';
import { logError } from '../utils/logger';

// Fetches one page of the feed plus what is needed to populate the corresponding PostCard components: whether the signed-in user has liked each post and each author's profile.
// Used for the first page and every page after it, so each page is only concerned with looking up its own posts and authors (not the whole feed again).
const fetchFeedPage = async (uid: string, cursor?: PostCursor) => { 
    const page = await postService.getPosts(cursor);

    // The like lookup and author look ups don't depend on each other, so they're being ran concurrently here.
    // getLikedPostIds checks the whole page in one query (instead of one read per post), and hands back the IDs of the posts the user has liked.
    const [likedIds, pageAuthors] = await Promise.all([
        postService.getLikedPostIds(page.posts.map(post => post.id), uid),
        profileService.getProfilesByUids(page.posts.map(post => post.uid))
    ]);

    // Turning the set of liked IDs into the post ID -> liked? map the cards read from (posts that aren't in the set weren't liked).
    const likedFlags: Record<string, boolean> = {};
    page.posts.forEach(post => { likedFlags[post.id] = likedIds.has(post.id); });

    return { ...page, likedFlags, pageAuthors };
}

// This component fetches all posts from the database and displays them in the feed.
// onPieceCommentClick is the Comment option in a piece's menu: it opens the post overlay like onCommentClick does, but with that piece attached to the comment box.
interface PostFeedProps {
    onCommentClick: (post: Post) => void,
    onPieceCommentClick?: (post: Post, pieceIndex: number) => void,
}

const PostFeed = ({ onCommentClick, onPieceCommentClick }: PostFeedProps) => {
    // Setting up a posts object that will hold all the posts from the Firestore collection and then be used to render each PostCard component.
    const [posts, setPosts] = useState<Post[]>([]);

    // Tracks which of the fetched posts the current user has liked (post ID -> liked?). Likes live in
    // each post's likes subcollection now, so this is looked up per post instead of read off the post doc.
    const [likedByMe, setLikedByMe] = useState<Record<string, boolean>>({});

    // Each post's author profile (UID -> profile). Posts only store the author's uid and username, so this is where the profile picture and the link to their profile come from.
    const [authors, setAuthors] = useState<Record<string, UserInfo>>({});

    const { requireVerification } = useUserAuth();
    const { showAlert } = useAlert();
    const { uid: currentUserId } = useSignedInUser();

    // Setting up state variables for loading and error. error is a simple flag, since what went wrong only matters for the console (the user just sees "Couldn't load posts").
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(false);

    // Tracking where the last loaded page of posts ended. This variable is passed back to getPosts so it can fetch the next page.
    // hasMore is the flag that determines whether or not there's another page to load.
    const [cursor, setCursor] = useState<PostCursor | null>(null);
    const [hasMore, setHasMore] = useState(false);

    // This flag is true when a later page of posts is being fetched (unrelated to loading state set up above which is only for the first page).
    const [loadMore, setLoadMore] = useState(false);

    // This flag is true when the last attempt to load another page failed. In this case, the web app will pause loading on scroll until the "Load more" button is clicked.
    // Without this in place, the feed would keep retrying (and showing alerts) for as long as its bottom is in view.
    const [loadMoreFailed, setLoadMoreFailed] = useState(false);

    // Initializing a div ref to represent the end of the feed, scrolling near it is what triggers the next page of posts to load.
    const feedEndRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        // This function leverages fetchFeedPage above to retrieve the first page of posts and their associated data, it then updates the necessary state variables accordingly.
        const fetchPosts = async () => {
            try {
                const page = await fetchFeedPage(currentUserId);

                setPosts(page.posts);
                setLikedByMe(page.likedFlags);
                setAuthors(page.pageAuthors);
                setCursor(page.cursor);
                setHasMore(page.hasMore);
                setLoading(false);
            } catch (error) {
                // Before, a failed fetch looked exactly like an empty feed. Now it's logged and the feed says so.
                logError("Failed to load posts:", error);
                setError(true);
                setLoading(false);
            }
        };

        fetchPosts();
    }, [currentUserId]);

    // Keeping the feed in sync when one of your posts is edited or deleted, whether that happened from a card here or from the overlay (which Home opens, so the feed can't hear about it any other way).
    // The cleanup stops listening when the feed unmounts, same as the chat subscriptions.
    useEffect(() => {
        return postService.subscribeToPostChanges((change) => {
            if (change.type === 'updated') {
                setPosts(prev => prev.map(post => post.id === change.post.id ? change.post : post));
            } else {
                setPosts(prev => prev.filter(post => post.id !== change.postId));
            }
        });
    }, []);

    // This function fetches the next page of posts after the last one has been loaded and appends them to the feed. The guard is in place to stop it from running twice at once or when there's nothing left.
    // A failure only shows an alert; the posts already loaded state and hasMore is unchanged so it can be tried again.
    const loadMorePosts = useCallback(async () => {
        if (loadMore || !hasMore || !cursor) return;

        setLoadMore(true);
        setLoadMoreFailed(false);
        try {
            const page = await fetchFeedPage(currentUserId, cursor);

            // Each setter takes the previous value (prev) and adds the new page to it, rather than replacing it.
            // Posts already in the feed are skipped, so a post can never show up twice (React also needs each card's key to be unique).
            setPosts(prev => {
                const loadedIds = new Set(prev.map(post => post.id));
                return [...prev, ...page.posts.filter(post => !loadedIds.has(post.id))];
            });
            setLikedByMe(prev => ({ ...prev, ...page.likedFlags }));
            setAuthors(prev => ({ ...prev, ...page.pageAuthors }));
            setCursor(page.cursor);
            setHasMore(page.hasMore);
        } catch (error) {
            logError("Failed to load more posts:", error);
            showAlert('error', "Couldn't load more posts. Try again.");
            setLoadMoreFailed(true);
        }
        setLoadMore(false);
    }, [loadMore, hasMore, cursor, currentUserId, showAlert]);

    // This hook sets up an intersection observer on the feed's end div, which triggers loadMorePosts when the end of the feed is within 400px of view (that way it's there before the user reaches it).
    useEffect(() => {
        const feedEnd = feedEndRef.current;
        if (!feedEnd || !hasMore || loadMore || loadMoreFailed) return;

        // root here is the feed's own scroll box (see Home.css), since the feed scrolls inside it rather than with the page.
        // The disconnect() call is necessary to stop the observer from firing again after the first time, since loadMorePosts will cause a re-render and the observer will be re-created.
        const observer = new IntersectionObserver(([entry]) => {
            if (!entry.isIntersecting) return;
            observer.disconnect();
            loadMorePosts();
        }, { root: feedEnd.closest('.post-feed'), rootMargin: '0px 0px 400px 0px' });
        
        observer.observe(feedEnd);
        return () => observer.disconnect();
    }, [hasMore, loadMore, loadMoreFailed, loadMorePosts]);

    // The Favorite option in a piece's menu: copies that piece into the signed-in user's style board archive.
    // The archive shows who the piece is from, so the post author's live username is used when their profile has loaded (same as the card's header), falling back to the one stored on the post.
    const handlePieceFavorite = async (post: Post, pieceIndex: number) => {
        if (!requireVerification("favorite pieces")) return;

        try {
            // pieceIndex is only the piece's position in the card being shown. The archive (and the rules) identify it by the piece's own id from here on.
            const added = await archiveService.favoritePiece(currentUserId, post, post.pieces[pieceIndex], authors[post.uid]?.username ?? post.username);
            showAlert(added ? 'success' : 'info', added ? "Added to your archive." : "That piece is already in your archive.");
        } catch (error) {
            logError("Failed to favorite piece:", error);
            showAlert('error', "Couldn't add that piece to your archive. Try again.");
        }
    };

    // Formats a date string into a readable format like "March 14, 2026".
    const formatDate = (dateStr: string): string => {
        const date = new Date(dateStr);
        return date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
    };

    // Loading, error, and empty feeds each get their own message instead of a blank feed.
    if (loading) return <LoadingSpinner label="Loading posts..." />;
    if (error) return <p className="post-feed-message">Couldn't load posts. Try reloading the page.</p>;
    // The feed is only empty if there's nothing left to load either. If every loaded post was deleted but more exist, the feed end below is all that renders, and the observer loads the next page right away.
    if (posts.length === 0 && !hasMore) return <p className="post-feed-message">No posts yet. Be the first to share a fit!</p>;

    return (
        <div className="post-feed-container">
            {posts.map((post) => (
                <PostCard
                    key={post.id}
                    postId={post.id}
                    username={post.username}
                    dateCreated={formatDate(post.createdAt)}
                    caption={post.caption}
                    imageURL={post.imageURL}
                    likeCount={post.likeCount || 0}
                    initiallyLiked={likedByMe[post.id] || false}
                    pieces={post.pieces || []}
                    hasDetails={post.hasDetails}
                    author={authors[post.uid]}
                    onCommentClick={() => onCommentClick(post)}
                    onPieceFavorite={(pieceIndex) => handlePieceFavorite(post, pieceIndex)}
                    onPieceComment={onPieceCommentClick && ((pieceIndex) => onPieceCommentClick(post, pieceIndex))}
                    // Only your own posts get the Edit/Delete menu. The subscription above updates the feed afterwards, so no callbacks are needed here.
                    menu={post.uid === currentUserId ? <PostMenu post={post} /> : undefined}
                />
            ))}

            {/* Only shown while there's another page. The button is the fallback for when loading on scroll fails.*/}
            {hasMore && (
                <div className="post-feed-end" ref={feedEndRef}>
                    {loadMore ? (
                        <LoadingSpinner size="sm" label="Loading more posts..." />
                    ) : (
                        <button className="post-feed-load-more" onClick={loadMorePosts}>Load more</button>
                    )}
                </div>
            )}

            {/* Shown under the last post once every page has been loaded. */}
            {!hasMore && <p className="post-feed-message">You're all caught up.</p>}
        </div>
    );
}

export default PostFeed;
