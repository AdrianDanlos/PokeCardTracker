import { useLayoutEffect, useRef } from "react";
import { Outlet, useLocation, useNavigationType } from "react-router-dom";

function RouteScrollManager() {
  const location = useLocation();
  const navigationType = useNavigationType();
  const scrollByKey = useRef<Record<string, number>>({});
  const prevKeyRef = useRef(location.key);

  useLayoutEffect(() => {
    const prevKey = prevKeyRef.current;
    if (prevKey !== location.key) {
      scrollByKey.current[prevKey] = window.scrollY;
      prevKeyRef.current = location.key;
    }

    if (navigationType === "POP") {
      const saved = scrollByKey.current[location.key];
      window.scrollTo(0, saved ?? 0);
    } else {
      window.scrollTo(0, 0);
    }
  }, [location.key, navigationType]);

  return null;
}

export function AppLayout() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <RouteScrollManager />
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <Outlet />
      </div>
    </div>
  );
}