import {
  Home,
  ListVideo,
  MoreHorizontal,
  Plus,
  Users,
  PanelRight,
  Search,
} from "lucide-react";
import type { WatchWorkspace } from "./watch-navigation";

export function WatchViewBar({
  hasSource,
  cinema,
  catalogueDenied,
  workspace,
  queueCount,
  searchQuery,
  setSearchQuery,
  browse,
  openCinema,
  navigate,
}: {
  hasSource: boolean;
  cinema: boolean;
  catalogueDenied: boolean;
  workspace: WatchWorkspace;
  queueCount: number;
  searchQuery: string;
  setSearchQuery(value: string): void;
  browse(): void;
  openCinema(): void;
  navigate(screen: WatchWorkspace): void;
}) {
  return (
    <div className="watch-viewbar">
      <div className="watch-desktop-toolbar">
        <div
          className="watch-source-tabs"
          role="tablist"
          aria-label="Media source"
        >
          {hasSource && (
            <button
              role="tab"
              aria-selected={cinema && workspace !== "queue"}
              onClick={openCinema}
            >
              Now Playing
            </button>
          )}
          {!catalogueDenied && (
            <button
              role="tab"
              aria-selected={!cinema && workspace === "home"}
              onClick={browse}
            >
              Catalogue
            </button>
          )}
          <button
            role="tab"
            aria-selected={!cinema && workspace === "add"}
            onClick={() => navigate("add")}
          >
            YouTube &amp; Links
          </button>
          <button
            role="tab"
            aria-selected={workspace === "queue"}
            onClick={() => navigate("queue")}
          >
            Queue ({queueCount})
          </button>
        </div>
        {cinema ? (
          <button
            className="watch-dock-return"
            title="Dock player"
            onClick={browse}
          >
            <PanelRight aria-hidden /> <span>Dock player</span>
          </button>
        ) : (
          !catalogueDenied && (
            <label className="watch-global-search">
              <Search aria-hidden />
              <input
                type="search"
                aria-label="Search media"
                placeholder="Search your library"
                value={searchQuery}
                onChange={(event) => {
                  setSearchQuery(event.target.value);
                  if (workspace !== "home") browse();
                }}
              />
            </label>
          )
        )}
      </div>
    </div>
  );
}

const destinations = [
  ["home", Home, "Home"],
  ["queue", ListVideo, "Queue"],
  ["add", Plus, "Add"],
  ["social", Users, "Social"],
  ["more", MoreHorizontal, "More"],
] as const;

export function WatchMobileNav({
  screen,
  navigate,
}: {
  screen: WatchWorkspace;
  navigate(screen: WatchWorkspace): void;
}) {
  return (
    <nav className="watch-mobile-nav" aria-label="Room navigation">
      {destinations.map(([id, Icon, label]) => (
        <button
          key={id}
          aria-current={screen === id ? "page" : undefined}
          onClick={() => navigate(id)}
        >
          <Icon />
          <span>{label}</span>
        </button>
      ))}
    </nav>
  );
}
