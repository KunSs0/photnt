import { Toaster } from "sonner";
import { SessionsPage } from "@/routes/SessionsPage";

export function App() {
  return (
    <>
      <SessionsPage />
      <Toaster
        theme="dark"
        position="top-right"
        toastOptions={{
          style: {
            background: "var(--bg-elevated)",
            border: "1px solid var(--border-default)",
            color: "var(--text-primary)",
            fontSize: "12px",
          },
        }}
      />
    </>
  );
}

export default App;
