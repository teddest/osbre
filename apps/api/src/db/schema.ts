import {
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

export const rulesetVersionStatus = pgEnum("ruleset_version_status", [
  "draft",
  "published",
  "active",
  "retired",
]);

export const evaluationStatus = pgEnum("evaluation_status", [
  "running",
  "completed",
  "failed",
  "limited",
]);

export const rulesets = pgTable(
  "rulesets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    key: varchar("key", { length: 128 }).notNull(),
    name: text("name").notNull(),
    description: text("description"),
    activeVersionId: uuid("active_version_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("rulesets_key_unique").on(table.key)],
);

export const rulesetVersions = pgTable(
  "ruleset_versions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    rulesetId: uuid("ruleset_id")
      .notNull()
      .references(() => rulesets.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    status: rulesetVersionStatus("status").default("draft").notNull(),
    definition: jsonb("definition").notNull(),
    definitionHash: varchar("definition_hash", { length: 128 }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    activatedAt: timestamp("activated_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("ruleset_versions_ruleset_version_unique").on(table.rulesetId, table.version),
    index("ruleset_versions_status_idx").on(table.status),
  ],
);

export const evaluations = pgTable(
  "evaluations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    rulesetVersionId: uuid("ruleset_version_id")
      .notNull()
      .references(() => rulesetVersions.id),
    strategy: varchar("strategy", { length: 64 }).notNull(),
    status: evaluationStatus("status").default("running").notNull(),
    inputSnapshot: jsonb("input_snapshot").notNull(),
    result: jsonb("result"),
    trace: jsonb("trace"),
    errorCode: varchar("error_code", { length: 128 }),
    errorMessage: text("error_message"),
    actorIssuer: text("actor_issuer"),
    actorSubject: text("actor_subject"),
    actorDisplayName: text("actor_display_name"),
    startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("evaluations_ruleset_version_idx").on(table.rulesetVersionId),
    index("evaluations_status_idx").on(table.status),
  ],
);

export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    rulesetId: uuid("ruleset_id").references(() => rulesets.id, { onDelete: "set null" }),
    eventType: varchar("event_type", { length: 128 }).notNull(),
    subjectType: varchar("subject_type", { length: 128 }).notNull(),
    subjectId: varchar("subject_id", { length: 128 }).notNull(),
    details: jsonb("details"),
    actorIssuer: text("actor_issuer"),
    actorSubject: text("actor_subject"),
    actorDisplayName: text("actor_display_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("audit_events_ruleset_idx").on(table.rulesetId),
    index("audit_events_subject_idx").on(table.subjectType, table.subjectId),
  ],
);
