import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './auth.jsx';
import Shell from './components/Shell.jsx';
import { CustomerSignup, Forgot, HelpCenter, Landing, Login, NotFound, Rate, Register, ResetPassword } from './pages/Public.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Tickets from './pages/Tickets.jsx';
import TicketDetail from './pages/TicketDetail.jsx';
import Team from './pages/Team.jsx';
import Performance from './pages/Performance.jsx';
import Audit from './pages/Audit.jsx';
import Settings from './pages/Settings.jsx';
import Account from './pages/Account.jsx';

function RequireAuth({ children }) {
  const { user } = useAuth();
  const location = useLocation();
  if (!user) return <Navigate to="/login" state={{ from: location.pathname + location.search }} replace />;
  return children;
}

// Role-based routing on the client. The API enforces the same rules, this just avoids dead-end screens.
function Roles({ allow, children }) {
  const { user } = useAuth();
  if (!allow.includes(user.role)) return <Navigate to={user.role === 'customer' ? '/tickets' : '/dashboard'} replace />;
  return children;
}

export default function App() {
  const { user } = useAuth();
  return (
    <Routes>
      <Route path="/" element={user ? <Navigate to={user.role === 'customer' ? '/tickets' : '/dashboard'} replace /> : <Landing />} />
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/join/:slug" element={<CustomerSignup />} />
      <Route path="/forgot" element={<Forgot />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/help/:slug" element={<HelpCenter />} />
      <Route path="/rate/:token" element={<Rate />} />

      <Route element={<RequireAuth><Shell /></RequireAuth>}>
        <Route path="/dashboard" element={<Roles allow={['admin', 'agent']}><Dashboard /></Roles>} />
        <Route path="/tickets" element={<Tickets />} />
        <Route path="/tickets/:id" element={<TicketDetail />} />
        <Route path="/performance" element={<Roles allow={['admin', 'agent']}><Performance /></Roles>} />
        <Route path="/team" element={<Roles allow={['admin']}><Team /></Roles>} />
        <Route path="/audit" element={<Roles allow={['admin']}><Audit /></Roles>} />
        <Route path="/settings" element={<Roles allow={['admin']}><Settings /></Roles>} />
        <Route path="/account" element={<Account />} />
      </Route>
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
