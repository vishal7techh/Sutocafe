import { useState, useEffect } from "react";
import { useTable } from "./hooks/useTable";
import { MenuPage } from "./customer/MenuPage";
import { InvalidTable } from "./components/InvalidTable";
import { QRCodesPage } from "./pages/admin/QRCodesPage";
import { AdminLoginPage } from "./pages/admin/AdminLoginPage";
import { AdminDashboardPage } from "./pages/admin/AdminDashboardPage";
import { isAuthenticated } from "./services/authService";

export default function App() {
  const { table, setDemoTable } = useTable();
  const [view, setView] = useState<"menu" | "qr" | "admin">(() => {
    const path = window.location.pathname;
    const search = window.location.search;
    if (path === "/qr" || search.includes("page=qr")) return "qr";
    if (path === "/admin" || search.includes("page=admin")) return "admin";
    return "menu";
  });

  const [authed, setAuthed] = useState(isAuthenticated);

  useEffect(() => {
    const handlePopState = () => {
      const path = window.location.pathname;
      const search = window.location.search;
      if (path === "/qr" || search.includes("page=qr")) setView("qr");
      else if (path === "/admin" || search.includes("page=admin")) setView("admin");
      else setView("menu");
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  if (view === "qr") {
    if (!authed) {
      return <AdminLoginPage onLoginSuccess={() => setAuthed(true)} />;
    }
    return (
      <QRCodesPage
        onBackToMenu={() => {
          window.history.pushState({}, "", "/admin");
          setView("admin");
        }}
      />
    );
  }

  if (view === "admin") {
    if (!authed) {
      return <AdminLoginPage onLoginSuccess={() => setAuthed(true)} />;
    }
    return (
      <AdminDashboardPage
        onLogout={() => setAuthed(false)}
        onOpenQRCodes={() => {
          window.history.pushState({}, "", "/qr");
          setView("qr");
        }}
      />
    );
  }

  // If table QR code is scanned (valid table number in URL), show Customer Menu directly
  if (table !== null) {
    return <MenuPage table={table} />;
  }

  // If an explicit /menu route or invalid ?table= parameter was scanned, show InvalidTable screen
  const hasTableParam = new URLSearchParams(window.location.search).has("table");
  const isMenuPath = window.location.pathname.startsWith("/menu");
  if (hasTableParam || isMenuPath) {
    return (
      <div className="app-shell flex min-h-screen flex-col">
        <InvalidTable
          onPickForTesting={(n) => setDemoTable(n)}
          onAdminClick={() => {
            window.history.pushState({}, "", "/admin");
            setView("admin");
          }}
        />
      </div>
    );
  }

  // Root URL (/) without a table parameter opens the Admin Panel directly
  if (!authed) {
    return <AdminLoginPage onLoginSuccess={() => setAuthed(true)} />;
  }

  return (
    <AdminDashboardPage
      onLogout={() => setAuthed(false)}
      onOpenQRCodes={() => {
        window.history.pushState({}, "", "/qr");
        setView("qr");
      }}
    />
  );
}


