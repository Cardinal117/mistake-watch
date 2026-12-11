"use client";

import type { ReactNode, RefObject } from "react";
import { ChevronLeft, ChevronRight, Film, Folder } from "lucide-react";

import type { MediaFolder, WatchMediaHubItem } from "../contracts";
import { LazyMediaPoster } from "../library/lazy-media-poster";

export function WatchDiscoverShelves({
  allowed,
  assetError,
  assetLoading,
  assets,
  collectionRowRef,
  collections,
  history,
  onAdd,
  onOpenCollection,
  onScrollRow,
  onTabChange,
  readyRowRef,
  renderCards,
  scrollRef,
  upcoming,
}: {
  allowed: boolean;
  assetError: string | null;
  assetLoading: boolean;
  assets: WatchMediaHubItem[];
  collectionRowRef: RefObject<HTMLDivElement | null>;
  collections: { folder: MediaFolder; items: WatchMediaHubItem[] }[];
  history: WatchMediaHubItem[];
  onAdd: () => void;
  onOpenCollection: (folderId: string) => void;
  onScrollRow: (row: RefObject<HTMLDivElement | null>, direction: -1 | 1) => void;
  onTabChange: (next: "discover" | "library" | "history") => void;
  readyRowRef: RefObject<HTMLDivElement | null>;
  renderCards: (
    list: WatchMediaHubItem[],
    eager?: boolean,
    variant?: "grid" | "history-list" | "ready" | "recent",
    rowRef?: RefObject<HTMLDivElement | null>,
    showActions?: boolean,
  ) => ReactNode;
  scrollRef: RefObject<HTMLDivElement | null>;
  upcoming: WatchMediaHubItem[];
}) {
  return (
    <>
      {collections.length > 0 && (
        <section className="watch-shelf" data-watch-shelf="collections">
          <div className="watch-shelf-heading">
            <h3>Your collections</h3>
            <div className="watch-shelf-heading-actions">
              <button onClick={() => onTabChange("library")}>View all</button>
              <button
                className="watch-shelf-arrow"
                aria-label="Previous collections"
                onClick={() => onScrollRow(collectionRowRef, -1)}
              >
                <ChevronLeft aria-hidden />
              </button>
              <button
                className="watch-shelf-arrow"
                aria-label="Next collections"
                onClick={() => onScrollRow(collectionRowRef, 1)}
              >
                <ChevronRight aria-hidden />
              </button>
            </div>
          </div>
          <div className="watch-collection-grid" ref={collectionRowRef}>
            {collections.slice(0, 12).map(({ folder, items: group }) => (
              <button
                key={folder.id}
                className="watch-collection"
                onClick={() => onOpenCollection(folder.id)}
              >
                <span className="watch-collection-art">
                  {group.slice(0, 3).map((i) => (
                    <span key={i.id}>
                      {i.thumbnailUrl ? (
                        <LazyMediaPoster
                          src={i.thumbnailUrl}
                          scrollRootRef={scrollRef}
                        />
                      ) : (
                        <Film />
                      )}
                    </span>
                  ))}
                </span>
                <span>
                  <Folder />
                  {folder.name}
                  <small>
                    {group.length} {group.length === 1 ? "video" : "videos"}
                  </small>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
      {allowed && !assetError && (
        <section className="watch-shelf" data-watch-shelf="ready">
          <div className="watch-shelf-heading">
            <h3>Ready to watch</h3>
            <div className="watch-shelf-heading-actions">
              <button onClick={() => onTabChange("library")}>
                View library
              </button>
              <button
                className="watch-shelf-arrow"
                aria-label="Previous ready to watch items"
                onClick={() => onScrollRow(readyRowRef, -1)}
              >
                <ChevronLeft aria-hidden />
              </button>
              <button
                className="watch-shelf-arrow"
                aria-label="Next ready to watch items"
                onClick={() => onScrollRow(readyRowRef, 1)}
              >
                <ChevronRight aria-hidden />
              </button>
            </div>
          </div>
          {renderCards(assets.slice(0, 8), true, "ready", readyRowRef, true)}
          {!assets.length && !assetLoading && (
            <div className="watch-empty">
              <Film aria-hidden />
              <h3>Nothing ready here yet</h3>
              <p>Ready media will appear here as your library grows.</p>
              <button onClick={onAdd}>Add media</button>
            </div>
          )}
        </section>
      )}
      {history.length > 0 && (
        <section className="watch-shelf" data-watch-shelf="recent">
          <div className="watch-shelf-heading">
            <h3>Recently watched</h3>
            <div className="watch-shelf-heading-actions">
              <button onClick={() => onTabChange("history")}>
                View history
              </button>
            </div>
          </div>
          {renderCards(history.slice(0, 4), false, "recent", undefined, false)}
        </section>
      )}
      {upcoming.length > 0 && (
        <section className="watch-shelf" data-watch-shelf="upcoming">
          <div className="watch-shelf-heading">
            <h3>Coming up in this room</h3>
          </div>
          {renderCards(upcoming.slice(0, 4), false, "grid", undefined, false)}
        </section>
      )}
    </>
  );
}
