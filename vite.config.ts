
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { loadEnv } from "vite";

const backendProxy = {
  target: "http://127.0.0.1:3001",
  changeOrigin: true,
  headers: {
    origin: "",
  },
};

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ".", "");
  const allowedHosts = env.VITE_DEV_ALLOWED_HOSTS
    ?.split(",")
    .map((host) => host.trim())
    .filter(Boolean);

  return {
    plugins: [react()],
    server: {
      host: "127.0.0.1",
      allowedHosts: allowedHosts?.length
        ? ["localhost", "127.0.0.1", ...allowedHosts]
        : ["localhost", "127.0.0.1", ".ngrok-free.app", ".ngrok-free.dev"],
      proxy: {
        "/api": backendProxy,
        "/webhook": backendProxy,
      },
    },
  };
});
