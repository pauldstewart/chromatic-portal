import { NavLink } from "react-router-dom";

/** The leave pages' own tabs, under the page title. */
export function LeaveTabs() {
  const cls = ({ isActive }: { isActive: boolean }) => (isActive ? "on" : undefined);
  return (
    <nav className="tabs" aria-label="Leave">
      <NavLink to="/leave" end className={cls}>Team</NavLink>
      <NavLink to="/leave/year" className={cls}>Year</NavLink>
      <NavLink to="/leave/mine" className={cls}>My leave</NavLink>
      <NavLink to="/leave/public-holidays" className={cls}>Public holidays</NavLink>
    </nav>
  );
}
