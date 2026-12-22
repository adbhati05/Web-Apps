import './ProfilePostGrid.css';
import { BsGrid3X3, BsHeartFill, BsChatLeftFill } from 'react-icons/bs';
import type { Post } from '../types';

// This component is the grid of a user's posts under the profile header, three square thumbnails per row like Instagram. Clicking one opens it in the PostOverlay (handled by the Profile page).
interface ProfilePostGridProps {
    posts: Post[],
    showHeading?: boolean, // Search already labels the grid above the results.
    hasMore?: boolean, // Whether the profile has more posts to load. The "No posts yet" message waits for it to be false, so a grid whose loaded posts were all deleted doesn't claim the user has none.
    onPostClick: (post: Post) => void,
}

const ProfilePostGrid = ({ posts, showHeading = true, hasMore = false, onPostClick }: ProfilePostGridProps) => {
    return (
        <div className='profile-post-grid-container'>
            {/* The profile uses the usual Posts label. Search supplies its own heading above the grid. */}
            {showHeading && (
                <div className='profile-post-grid-tabs'>
                    <div className='profile-post-grid-tab'>
                        <BsGrid3X3 />
                        <span>Posts</span>
                    </div>
                </div>
            )}

            {posts.length === 0 && !hasMore ? (
                <p className='profile-post-grid-message'>No posts yet.</p>
            ) : (
                <div className='profile-post-grid'>
                    {posts.map((post) => (
                        <button key={post.id} className='profile-post-grid-item' onClick={() => onPostClick(post)} aria-label="Open post">
                            <img src={post.imageURL} alt={post.caption} />

                            {/* Hidden until hover, then shows the post's like and comment counts over the thumbnail. The comment icon is the square one (filled here, since it sits on the photo), matching the post cards' comment button. */}
                            <div className='profile-post-grid-item-overlay'>
                                <span><BsHeartFill /> {post.likeCount || 0}</span>
                                <span><BsChatLeftFill /> {post.commentCount || 0}</span>
                            </div>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
};

export default ProfilePostGrid;
