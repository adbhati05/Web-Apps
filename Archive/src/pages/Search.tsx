import './Profile.css';
import './Search.css';
import { useEffect, useRef, useState } from 'react';
import TopBar from '../components/TopBar';
import LeftSideBar from '../components/LeftSideBar';
import SearchField from '../components/SearchField';
import SearchResults from '../components/SearchResults';
import PostOverlay from '../components/PostOverlay';
import type { Post } from '../types';

const Search = () => {
    // Typing looks up accounts. The grid keeps its current posts until you submit or clear the field.
    const [query, setQuery] = useState('');
    const [postQuery, setPostQuery] = useState('');
    const [open, setOpen] = useState(false);

    // Keep the selected post separate so closing its overlay brings you back to the same results.
    const [selectedPost, setSelectedPost] = useState<Post | null>(null);

    // The field and the suggestions share a wrapper. Moving between them should leave the dropdown open.
    const controls = useRef<HTMLDivElement>(null);
    const text = query.trim().toLowerCase();

    // Clearing the field also clears the last submitted search, bringing the recent posts back.
    const changeQuery = (value: string) => {
        setQuery(value);
        setOpen(!!value.trim());
        if (!value.trim()) setPostQuery('');
    };

    // Enter and the dropdown's Search posts button both run the same search.
    const searchPosts = () => {
        // Keep keyboard users at the field when the dropdown disappears. Tapping Search still dismisses the mobile keyboard.
        const field = controls.current?.querySelector('input');
        if (document.documentElement.classList.contains('keyboard-navigation')) field?.focus();
        else field?.blur();

        setPostQuery(text);
        setOpen(false);
    };

    // Clicking a photo or tabbing out dismisses suggestions without clearing the field.
    useEffect(() => {
        if (!open) return;

        const dismiss = (event: Event) => {
            if (!controls.current?.contains(event.target as Node)) setOpen(false);
        };

        document.addEventListener('pointerdown', dismiss);
        document.addEventListener('focusin', dismiss);

        // Remove both listeners once the suggestions close or the user leaves Search.
        return () => {
            document.removeEventListener('pointerdown', dismiss);
            document.removeEventListener('focusin', dismiss);
        };
    }, [open]);

    return (
        <div>
            <TopBar />
            <div className='profile-main-layout'>
                <LeftSideBar />
                <main className='profile-container search-container'>
                    <div className='search-controls' ref={controls} onKeyDownCapture={event => {
                        // The first Escape closes the dropdown. A second clears the search.
                        if (open && event.key === 'Escape') {
                            event.preventDefault();
                            event.stopPropagation();
                            controls.current?.querySelector('input')?.focus();
                            setOpen(false);
                        }
                    }}>
                        {/* Focusing the field again brings back account matches for the current text. */}
                        <form role="search" onSubmit={event => { event.preventDefault(); searchPosts(); }}
                            onFocus={event => { if (event.target instanceof HTMLInputElement) setOpen(!!text); }} onClick={() => setOpen(!!text)}>
                            <SearchField value={query} onChange={changeQuery} placeholder="Search Archive" />
                        </form>

                        {/* Keep the account buttons outside the form so following someone never submits a post search. */}
                        {open && text && (
                            <div className='search-suggestions' key={text}>
                                {/* The label keeps the capitalization the user typed. The lookup uses the lowercased text above. */}
                                <button className='search-posts-button' onClick={searchPosts}>
                                    Search posts for “{query.trim()}”
                                </button>
                                <SearchResults kind="accounts" text={text} />
                            </div>
                        )}
                    </div>

                    {/* Only a new post search resets the grid's scroll position and cursor. */}
                    <div key={postQuery} className='search-content'>
                        <section>
                            <h2>{postQuery ? `Posts for “${postQuery}”` : 'Recent posts'}</h2>
                            <SearchResults kind="posts" text={postQuery} onPostClick={setSelectedPost} />
                        </section>
                    </div>
                </main>
            </div>

            {/* Unlike the Home feed, Search only shows a thumbnail before the post opens. */}
            {selectedPost && <PostOverlay post={selectedPost} showMobilePhoto onClose={() => setSelectedPost(null)} />}
        </div>
    );
};

export default Search;
