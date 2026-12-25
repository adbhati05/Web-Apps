import type { RenderThumbnail } from './PieceThumbnail';
import './ArchiveSideBar.css';
import { BsPlusLg } from 'react-icons/bs';
import PieceItem from './PieceItem';
import LoadingSpinner from './LoadingSpinner';
import type { ArchivedPiece } from '../types';

// This component is the style board's right side bar, labeled "Collection" so it isn't confused with the app's name (the code and database still call it the archive): every piece the user has favorited from posts or added themselves, newest first.
// Each piece says who it's from and uses the same PieceItem as the post cards, but the chevron opens a wider dropdown here.
// The Add a piece button at the top opens the overlay for adding one of your own pieces (the style board page handles opening it and the saving).
interface ArchiveSideBarProps {
    renderThumbnail: RenderThumbnail,
    pieces: ArchivedPiece[],
    loading: boolean,
    error: boolean,
    onAddClick: () => void,
    onRemove: (piece: ArchivedPiece) => void,
}

const ArchiveSideBar = ({ renderThumbnail, pieces, loading, error, onAddClick, onRemove }: ArchiveSideBarProps) => {
    return (
        <div className='archive-side-bar-container'>
            <h2 className='archive-side-bar-title'>Collection</h2>

            <button className='archive-side-bar-add-button' onClick={onAddClick}>
                <BsPlusLg /> Add a piece
            </button>

            {loading ? (
                <LoadingSpinner size="sm" label="Loading collection..." />
            ) : error ? (
                <p className='archive-side-bar-message'>Couldn't load your collection.</p>
            ) : pieces.length === 0 ? (
                <p className='archive-side-bar-message'>No pieces yet. Favorite a piece from a post on the feed, or add one of your own.</p>
            ) : (
                <div className='archive-side-bar-list'>
                    {/* Show longer details in a dropdown so expanding one piece doesn't push the rest down the sidebar. */}
                    {pieces.map((piece) => (
                        <PieceItem
                            key={piece.id}
                            piece={piece}
                            thumbnail={renderThumbnail(piece)}
                            detailsDropdown
                            hasDetails={piece.hasDetails}
                            // Your own pieces say so, and favorites name the person whose post they came from.
                            subtitle={piece.source === 'own' ? 'Your piece' : `from ${piece.fromUsername}`}
                            actions={[{ label: 'Remove', onClick: () => onRemove(piece), danger: true }]}
                        />
                    ))}
                </div>
            )}
        </div>
    );
};

export default ArchiveSideBar;
