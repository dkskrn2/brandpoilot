import { createBrowserRouter, Navigate } from "react-router-dom";
import { App } from "./App";
import { AdminChannelsPage } from "./pages/AdminChannelsPage";
import { BrandSettingsPage } from "./pages/BrandSettingsPage";
import { ChannelsPage } from "./pages/ChannelsPage";
import { OnboardingPage } from "./pages/OnboardingPage";
import { PublishQueuePage } from "./pages/PublishQueuePage";
import { SourcesPage } from "./pages/SourcesPage";

export const router = createBrowserRouter(
  [
    {
      path: "/",
      element: <App />,
      children: [
        { index: true, element: <Navigate to="/onboarding" replace /> },
        { path: "onboarding", element: <OnboardingPage /> },
        { path: "publish-queue", element: <PublishQueuePage /> },
        { path: "sources", element: <SourcesPage /> },
        { path: "channels", element: <ChannelsPage /> },
        { path: "admin/channels", element: <AdminChannelsPage /> },
        { path: "brand-settings", element: <BrandSettingsPage /> }
      ]
    }
  ],
  {
    future: {
      v7_relativeSplatPath: true
    }
  }
);
