import { Navigate, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { Header } from "./components/Header";
import { useSession } from "./lib/session";
import { SignIn } from "./pages/SignIn";
import { SetPassword } from "./pages/SetPassword";
import { Home } from "./pages/Home";
import { Employees } from "./pages/Employees";
import { Settings } from "./pages/Settings";
import { Leave } from "./pages/Leave";
import { MyLeave } from "./pages/MyLeave";
import { RequestLeave } from "./pages/RequestLeave";
import { PublicHolidays } from "./pages/PublicHolidays";
import { Approvals } from "./pages/Approvals";
import { Payslips } from "./pages/Payslips";
import { PayslipUpload } from "./pages/PayslipUpload";
import { Documents } from "./pages/Documents";

function SignedIn() {
  const { loading, session, me, blocked, failed } = useSession();
  const location = useLocation();
  if (loading) return <p className="loading">Loading…</p>;
  if (!session || blocked) return <Navigate to="/sign-in" replace state={{ from: location.pathname, blocked }} />;
  if (!me) {
    return failed
      ? <p className="loading" role="alert">Your details didn't load. Check your connection, then reload the page.</p>
      : <p className="loading">Loading…</p>;
  }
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
        <Route path="/leave" element={<Leave view="team" />} />
        <Route path="/leave/year" element={<Leave view="year" />} />
        <Route path="/leave/mine" element={<MyLeave />} />
        <Route path="/leave/request" element={<RequestLeave />} />
        <Route path="/leave/public-holidays" element={<PublicHolidays />} />
        <Route path="/payslips" element={<Payslips />} />
        <Route path="/payslips/upload" element={<Only when={(m) => m.is_payroll}><PayslipUpload /></Only>} />
        <Route path="/documents" element={<Documents />} />
        <Route path="/approvals" element={<Only when={(m) => m.is_manager}><Approvals /></Only>} />
        <Route path="/employees" element={<Only when={(m) => m.is_admin}><Employees /></Only>} />
        <Route path="/settings" element={<Only when={(m) => m.is_admin}><Settings /></Only>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
