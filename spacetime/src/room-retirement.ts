import { t } from "spacetimedb/server";
import { spacetimedb } from "./module-schema";
import { isTrustedRecommendationAuthority } from "./recommendation-authority";

// Only the durable lifecycle worker may retire a room. No room IDs come from
// a user-callable mutation. The marker contains no media/member data and prevents
// already-issued grants from resurrecting a purged room.
export const retire_room = spacetimedb.reducer(
  { room_id: t.string(), purge: t.bool() },
  (ctx, { room_id, purge }) => {
    if (!isTrustedRecommendationAuthority(ctx))
      throw new Error("Trusted authority required");
    if (
      purge &&
      [...ctx.db.recommendation_event_outbox.by_room_id.filter(room_id)].some(
        (event) =>
          event.event_type === "media_liked" ||
          event.event_type === "media_unliked",
      )
    ) {
      throw new Error("Pending preferences must be persisted before cleanup");
    }
    if (!ctx.db.retired_room.room_id.find(room_id))
      ctx.db.retired_room.insert({ room_id });
    const indexedTables = [
      ctx.db.room_participant_session,
      ctx.db.room_participant_presence,
      ctx.db.room_participant,
      ctx.db.room_permission,
      ctx.db.room_seed_grant,
      ctx.db.room_admission_grant,
      ctx.db.listener_grant,
      ctx.db.listener_cursor,
      ...(purge
        ? [
            ctx.db.live_queue_item,
            ctx.db.room_chat_message,
            ctx.db.room_error,
            ctx.db.room_kick,
            ctx.db.room_member_revocation,
            ctx.db.guest_media_preference,
            ctx.db.recommendation_event_outbox,
            ctx.db.recommendation_playback_memory,
            ctx.db.recommendation_processed_action,
            ctx.db.listener_coverage,
            ctx.db.listener_receipt_outbox,
          ]
        : []),
    ];
    for (const table of indexedTables) {
      const scoped = table as unknown as {
        by_room_id: { filter(id: string): Iterable<{ room_id: string }> };
        delete(row: { room_id: string }): unknown;
      };
      for (const row of [...scoped.by_room_id.filter(room_id)])
        scoped.delete(row);
    }
    if (purge) {
      const singletonTables = [
        ctx.db.room_session,
        ctx.db.room_rhythm_profile,
        ctx.db.recommendation_event_overflow,
        ctx.db.recommendation_playback_occurrence,
        ctx.db.recommendation_room_session,
      ];
      for (const table of singletonTables) {
        const scoped = table as unknown as {
          room_id: { find(id: string): { room_id: string } | undefined };
          delete(row: { room_id: string }): unknown;
        };
        const row = scoped.room_id.find(room_id);
        if (row) scoped.delete(row);
      }
    } else {
      const session = ctx.db.room_session.room_id.find(room_id);
      if (session)
        ctx.db.room_session.room_id.update({
          ...session,
          status: "paused",
          controller_identity: undefined,
        });
    }
  },
);
