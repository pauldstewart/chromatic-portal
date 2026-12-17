import { Navigate, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { Header } from "./components/Header";
import { useSession } from "./lib/session";
import { SignIn } from "./pages/SignIn";
import { SetPassword } from "./pages/SetPassword";
import { Home } from "./pages/Home";
import { Employees } from "./pages/Employees";
import { Settings } from "./pages/Settings";
import { NotReady } from "./pages/NotReady";

function SignedIn() {
  const { loading, session, me, blocked } = useSession();
  const location = useLocation();
  if (loading) return <p className="loading">Loading…</p>;
  if (!session || blocked) return <Navigate to="/sign-in" replace state={{ from: location.pathname, blocked }} />;
  if (!me) return <p className="loading">Loading…</p>;
  return (
    <>
      <Header />
      <Outlet />
    </>
  );
}

function Only({ when, children }: { when: (me: NonNullable<ReturnType<typeof useSession>["me"]>) => boolean; children: JSX.Element }) {
  const { me } = useSession();
  if (!me || !when(me)) return <Navigate to="/" replace />;
  return children;
}

export function App() {
  return (
    <Routes>
      <Route path="/sign-in" element={<SignIn />} />
      <Route path="/set-password" element={<SetPassword />} />
      <Route element={<SignedIn />}>
        <Route index element={<Home />} />
        <Route path="/leave/*" element={<NotReady title="Leave" />} />
        <Route path="/payslips" element={<NotReady title="Payslips" />} />
        <Route path="/documents" element={<NotReady title="Documents" />} />
        <Route path="/approvals" element={<Only when={(m) => m.is_manager}><NotReady title="Leave requests" /></Only>} />
        <Route path="/employees" element={<Only when={(m) => m.is_admin}><Employees /></Only>} />
        <Route path="/settings" element={<Only when={(m) => m.is_admin}><Settings /></Only>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
