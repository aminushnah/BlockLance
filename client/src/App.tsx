import { Navigate, Route, Routes } from "react-router-dom";
import { AppShell, Toasts } from "./components/AppShell";
import { Skeleton } from "./components/ui";
import { useApp } from "./context/AppContext";
import Contracts from "./pages/Contracts";
import Dashboard from "./pages/Dashboard";
import Disputes from "./pages/Disputes";
import ForgotPassword from "./pages/ForgotPassword";
import Jobs from "./pages/Jobs";
import Ledger from "./pages/Ledger";
import Login from "./pages/Login";
import PostJob from "./pages/PostJob";
import Register from "./pages/Register";
import ResetPassword from "./pages/ResetPassword";
import RoleSelect from "./pages/RoleSelect";
import Settings from "./pages/Settings";
import WalletPage from "./pages/WalletPage";

export default function App() {
  const { user, booting } = useApp();
  if (booting) return <div className="mx-auto max-w-lg p-10"><Skeleton /></div>;

  if (!user) {
    return (
      <>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
        <Toasts />
      </>
    );
  }
  return (
    <Routes>
      {/* Signing in or registering lands on role selection */}
      <Route path="/login" element={<Navigate to="/role" replace />} />
      <Route path="/register" element={<Navigate to="/role" replace />} />
      <Route path="/role" element={<RoleSelect />} />
      <Route element={<AppShell />}>
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/post-job" element={user.activeRole === "CLIENT" ? <PostJob /> : <Navigate to="/jobs" replace />} />
        <Route path="/jobs/:id?" element={<Jobs />} />
        <Route path="/contracts/:id?" element={<Contracts />} />
        <Route path="/disputes/:id?" element={<Disputes />} />
        <Route path="/ledger" element={<Ledger />} />
        <Route path="/wallet" element={<WalletPage />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Route>
    </Routes>
  );
}
