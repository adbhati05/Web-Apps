import './PieceThumbnail.css';
import { useEffect, useState } from 'react';
import { archiveService } from '../services/archive.service';
import type { ArchivedPiece, FitPiece, Post } from '../types';

// The archive, picker and fit cards all use the same lookup on the Style Board.
export type RenderThumbnail = (piece: ArchivedPiece | FitPiece) => React.ReactNode;

interface PieceThumbnailProps {
    postId: string,
    name: string,
    onOpen: (post: Post) => void
}

const PieceThumbnail = ({ postId, name, onOpen }: PieceThumbnailProps) => {
    const [post, setPost] = useState<Post | null>(null);

    // Remember which image failed so a replacement URL on the same post can still load.
    const [failedUrl, setFailedUrl] = useState<string>();

    // The archive and fit never store the image, so it always comes from the post.
    useEffect(() => archiveService.subscribeToSource(postId, setPost), [postId]);

    // A removed Storage image shouldn't leave a broken button beside the piece.
    if (!post?.imageURL || post.imageURL === failedUrl) return null;

    return (
        <button className='piece-thumbnail' aria-label={`Open original post for ${name}`} onClick={e => {
            // Clicking the rest of a fit card opens the fit editor.
            e.stopPropagation();
            onOpen(post);
        }}>
            <img src={post.imageURL} alt="" loading="lazy" onError={() => setFailedUrl(post.imageURL)} />
        </button>
    );
};

export default PieceThumbnail;
