import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { initials, useSession } from "../lib/session";
import { supabase } from "../lib/supabase";

/** Waiting requests a manager can decide (their own go to another manager). */
function useWaitingCount(managerId: string | null) {
  const [n, setN] = useState(0);
  const { pathname } = useLocation();
  useEffect(() => {
    if (!managerId) return;
    const load = () => supabase.from("leave_requests").select("id", { count: "exact", head: true })
      .eq("status", "waiting").neq("employee_id", managerId)
      .then(({ count }) => setN(count ?? 0));
    load();
    window.addEventListener("portal:leave-changed", load);
    return () => window.removeEventListener("portal:leave-changed", load);
  }, [managerId, pathname]);
  return n;
}

export function Header() {
  const { me, signOut } = useSession();
  const [menuOpen, setMenuOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const { pathname } = useLocation();
  const accountRef = useRef<HTMLDivElement>(null);
  const waiting = useWaitingCount(me?.is_manager ? me.id : null);

  useEffect(() => {
    setMenuOpen(false);
    setAccountOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!accountOpen) return;
    const close = (e: MouseEvent) => {
      if (accountRef.current && !accountRef.current.contains(e.target as Node)) setAccountOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setAccountOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [accountOpen]);

  if (!me) return null;
  const name = `${me.first_name} ${me.last_name}`.trim();
  const navClass = ({ isActive }: { isActive: boolean }) => (isActive ? "active" : undefined);

  return (
    <header className="site-header">
      <div className="inner">
        <Link to="/" className="brand">
          <img src="/chromatic-logo.png" alt="Chromatic" width={135} height={22} />
          <span>Portal</span>
        </Link>
        <nav className="nav nav-main" aria-label="Main">
          <NavLink to="/" end className={navClass}>Home</NavLink>
          <NavLink to="/leave" className={navClass}>Leave</NavLink>
          <NavLink to="/payslips" className={navClass}>Payslips</NavLink>
          <NavLink to="/documents" className={navClass}>Documents</NavLink>
        </nav>
        <div className="nav nav-side">
          {me.is_manager && (
            <NavLink to="/approvals" className={navClass}>
              Approvals {waiting > 0 && <span className="count">{waiting}</span>}
            </NavLink>
          )}
          {me.is_admin && <NavLink to="/employees" className={navClass}>Employees</NavLink>}
          {me.is_admin && <NavLink to="/settings" className={navClass}>Settings</NavLink>}
          <div className="account" ref={accountRef}>
            <button type="button" className="avatar" aria-label={`Account: ${name}`} aria-expanded={accountOpen}
              onClick={() => setAccountOpen((o) => !o)}>
              {initials(me.first_name, me.last_name)}
            </button>
            {accountOpen && (
              <div className="popover">
                <div className="who"><strong>{name}</strong>{me.email}</div>
                <button type="button" onClick={() => void signOut()}>Sign out</button>
              </div>
            )}
          </div>
        </div>
        <button type="button" className="menu-btn" aria-expanded={menuOpen} aria-controls="mobile-menu"
          onClick={() => setMenuOpen((o) => !o)}>
          Menu {me.is_manager && waiting > 0 && <span className="count">{waiting}</span>}
        </button>
      </div>
      <nav id="mobile-menu" className={`mobile-menu${menuOpen ? " open" : ""}`} aria-label="Menu">
        <Link to="/">Home</Link>
        <Link to="/leave">Leave</Link>
        <Link to="/leave/mine" className="sub">My holidays</Link>
        <Link to="/leave/request" className="sub">Request leave</Link>
        <Link to="/leave/public-holidays" className="sub">Public holidays</Link>
        <Link to="/payslips">Payslips</Link>
        <Link to="/documents">Documents</Link>
        {(me.is_manager || me.is_admin) && <hr />}
        {me.is_manager && <Link to="/approvals">Approvals {waiting > 0 && <span className="count">{waiting}</span>}</Link>}
        {me.is_admin && <Link to="/employees">Employees</Link>}
        {me.is_admin && <Link to="/settings">Settings</Link>}
        <hr />
        <button type="button" onClick={() => void signOut()}>Sign out</button>
      </nav>
    </header>
  );
}
