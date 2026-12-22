import './SearchField.css';
import { useRef } from 'react';
import { BsSearch, BsX } from 'react-icons/bs';

interface SearchFieldProps {
    value: string,
    onChange: (text: string) => void,
    placeholder: string
}

// The page and both follow lists use the same field. Clearing it restores the original view.
const SearchField = ({ value, onChange, placeholder }: SearchFieldProps) => {
    const inputRef = useRef<HTMLInputElement>(null);

    // Keep the cursor in the field so another search can start right away.
    const clear = () => {
        onChange('');
        inputRef.current?.focus();
    };

    return (
        <div className='search-field'>
            {/* Clicking the magnifying glass puts the cursor in the same input as clicking the placeholder. */}
            <label>
                <BsSearch aria-hidden="true" />
                <input
                    ref={inputRef}
                    type="search"
                    aria-label={placeholder}
                    placeholder={placeholder}
                    value={value}
                    maxLength={100}
                    onChange={event => onChange(event.target.value)}
                    onKeyDown={event => {
                        // Clear a search before letting Escape close the whole modal.
                        if (event.key === 'Escape' && value) {
                            event.stopPropagation();
                            event.preventDefault();
                            onChange('');
                        }
                    }}
                />
            </label>

            {/* Only show the X while there's something to clear. */}
            {value && (
                <button type="button" className='search-clear' aria-label="Clear search" onClick={clear}>
                    <BsX />
                </button>
            )}
        </div>
    );
};

export default SearchField;
