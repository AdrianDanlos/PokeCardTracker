import { QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Toaster, toast } from "sonner";
import App from "./App";
import "./index.css";
import { getErrorMessage } from "@/lib/error-message";

const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error) => {
      toast.error(getErrorMessage(error, "Something went wrong"));
    },
  }),
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
      <Toaster
        theme="dark"
        position="bottom-center"
        toastOptions={{
          classNames: {
            toast:
              "group toast border border-border bg-surface-elevated text-foreground shadow-xl",
            error: "group-[.toast]:text-red-400",
            title: "text-foreground",
            description: "text-muted",
          },
        }}
      />
    </QueryClientProvider>
  </StrictMode>,
);