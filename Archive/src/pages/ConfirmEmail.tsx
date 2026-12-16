import './ResetPassword.css';
import '../auth/ResetPasswordCard.css';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { authService, type EmailOperation } from '../services/auth.service';
import LoadingSpinner from '../components/LoadingSpinner';

type Status = 'checking' | 'ready' | 'saving' | 'complete' | 'invalid' | 'error';

// Both public pages share the reset card. The route determines which Firebase operation is allowed.
const ConfirmEmail = ({ operation }: { operation: EmailOperation }) => {
    const [params] = useSearchParams();
    const code = params.get('mode') === operation ? params.get('oobCode') : null;

    // Starting fresh if a second link opens while the same page is mounted.
    return (
        <div className="reset-password-layout">
            <ConfirmationCard key={code} code={code} operation={operation} />
        </div>
    );
};

const ConfirmationCard = ({ code, operation }: { code: string | null, operation: EmailOperation }) => {
    const changing = operation === 'verifyAndChangeEmail';
    const [status, setStatus] = useState<Status>(code ? 'checking' : 'invalid');
    const [email, setEmail] = useState('');

    // Checking a link doesn't spend it. Email previews can open the page before the recipient does.
    useEffect(() => {
        if (!code) return;
        let cancelled = false;

        authService.checkEmailAction(code, operation).then(address => {
            if (cancelled) return;
            setEmail(address);
            setStatus(address ? 'ready' : 'invalid');
        }).catch(error => {
            if (!cancelled) setStatus(failureStatus(error));
        });

        return () => { cancelled = true; };
    }, [code, operation]);

    // Only the confirmation button can apply the code. Firebase rejects expired and reused links.
    const confirm = async () => {
        if (!code || status !== 'ready') return;
        setStatus('saving');

        try {
            await authService.confirmEmailAction(code);
            setStatus('complete');
        } catch (error) {
            setStatus(failureStatus(error));
        }
    };

    return (
        <div className="reset-password-card-container" aria-live="polite">
            Archive

            {status === 'checking' && <LoadingSpinner label="Checking your link..." />}

            {(status === 'ready' || status === 'saving') && (
                <>
                    <p className="reset-password-message">
                        {changing ? 'Confirm your new login email:' : 'Verify your email address:'}
                        <span className="reset-password-email">{email}</span>
                    </p>
                    <button className="reset-password-button" disabled={status === 'saving'} onClick={confirm}>
                        {status === 'saving' ? 'Confirming...' : changing ? 'Confirm email change' : 'Verify email'}
                    </button>
                </>
            )}

            {status === 'complete' && (
                <p className="reset-password-message">
                    {changing ? 'Email changed. Use your new address the next time you log in.' : 'Your email has been verified.'}
                </p>
            )}

            {status === 'invalid' && (
                <p className="reset-password-message">
                    This link is invalid, expired, or already used. Request a new link from Account info.
                </p>
            )}

            {status === 'error' && (
                <>
                    <p className="reset-password-message">We couldn’t confirm your email. Check your connection and try again.</p>
                    <button className="reset-password-button" onClick={() => window.location.reload()}>Try again</button>
                </>
            )}

            {/* Reloading Archive picks up the latest Auth session even in the tab that applied the code. */}
            {(status === 'complete' || status === 'invalid') && (
                <button className="reset-password-button" onClick={() => window.location.replace(status === 'complete' ? '/' : '/settings/account-info')}>
                    Continue to Archive
                </button>
            )}
        </div>
    );
};

// A temporary connection problem shouldn't tell the recipient their link has expired.
const failureStatus = (error: unknown): Status => {
    const code = (error as { code?: string })?.code;
    return code === 'auth/invalid-action-code' || code === 'auth/expired-action-code' || code === 'auth/user-not-found'
        ? 'invalid' : 'error';
};

export default ConfirmEmail;
