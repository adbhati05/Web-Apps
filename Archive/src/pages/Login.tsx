import { Navigate } from 'react-router-dom';
import LoginCard from '../auth/LoginCard';
import { useUserAuth } from '../auth/UserAuthContext';
import './Login.css';

const Login = () => {
    const { status } = useUserAuth();

    // A new session always starts on Home, even when another account signed out from a different page.
    if (status === 'ready') return <Navigate to="/" replace />;

    return (
        <div className='login-layout'><LoginCard /></div>
    );
}

export default Login;