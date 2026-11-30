import {
  foreignKey,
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

export const tenants = pgTable("tenants", {
  id: varchar("id", { length: 255 }).primaryKey(),
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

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
    tenantId: varchar("tenant_id", { length: 255 }).notNull().references(() => tenants.id, { onDelete: "restrict" }),
    key: varchar("key", { length: 128 }).notNull(),
    name: text("name").notNull(),
    description: text("description"),
    activeVersionId: uuid("active_version_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("rulesets_tenant_key_unique").on(table.tenantId, table.key),
    uniqueIndex("rulesets_tenant_id_unique").on(table.tenantId, table.id),
    index("rulesets_tenant_created_idx").on(table.tenantId, table.createdAt, table.id),
  ],
);

export const rulesetVersions = pgTable(
  "ruleset_versions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: varchar("tenant_id", { length: 255 }).notNull().references(() => tenants.id, { onDelete: "restrict" }),
    rulesetId: uuid("ruleset_id").notNull(),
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
    uniqueIndex("ruleset_versions_tenant_id_unique").on(table.tenantId, table.id),
    index("ruleset_versions_tenant_status_idx").on(table.tenantId, table.status),
    foreignKey({
      columns: [table.tenantId, table.rulesetId],
      foreignColumns: [rulesets.tenantId, rulesets.id],
      name: "ruleset_versions_tenant_ruleset_fk",
    }).onDelete("cascade"),
  ],
);

export const evaluations = pgTable(
  "evaluations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: varchar("tenant_id", { length: 255 }).notNull().references(() => tenants.id, { onDelete: "restrict" }),
    rulesetVersionId: uuid("ruleset_version_id").notNull(),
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
    index("evaluations_tenant_version_idx").on(table.tenantId, table.rulesetVersionId),
    index("evaluations_tenant_created_idx").on(table.tenantId, table.createdAt),
    index("evaluations_status_idx").on(table.status),
    foreignKey({
      columns: [table.tenantId, table.rulesetVersionId],
      foreignColumns: [rulesetVersions.tenantId, rulesetVersions.id],
      name: "evaluations_tenant_version_fk",
    }),
  ],
);

export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: varchar("tenant_id", { length: 255 }).notNull().references(() => tenants.id, { onDelete: "restrict" }),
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
    index("audit_events_tenant_ruleset_idx").on(table.tenantId, table.rulesetId),
    index("audit_events_tenant_subject_idx").on(table.tenantId, table.subjectType, table.subjectId),
  ],
);
