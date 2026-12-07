import React from "react";
import { createRoot } from "react-dom/client";
import { DeployBatchV2 } from "./DeployBatchV2";
import "./style.css";
import "./deploy.css";

const local =
  import.meta.env.DEV &&
  ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {local ? (
      <DeployBatchV2 />
    ) : (
      <main className="deploy-page">
        <h1>로컬 서버에서 열어주세요</h1>
        <p>deposit-page에서 npm run deploy:local을 실행하세요.</p>
      </main>
    )}
  </React.StrictMode>,
);
