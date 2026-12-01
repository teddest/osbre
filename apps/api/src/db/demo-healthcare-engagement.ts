import type { ComparisonOperator, Condition, JsonValue, RuleSet, ValueExpression } from "../core/index.js";

const path = (binding: string, field: string): ValueExpression => ({ kind: "path", binding, path: field });
const literal = (value: JsonValue): ValueExpression => ({ kind: "literal", value });
const compare = (operator: ComparisonOperator, left: ValueExpression, right: ValueExpression): Condition => ({ kind: "compare", operator, left, right });
const all = (...conditions: Condition[]): Condition => ({ kind: "all", conditions });

export const healthcareEngagementDefinition: RuleSet = {
  id: "hcp-education-omnichannel",
  version: 1,
  operatorVersion: "v1",
  rules: [
    {
      id: "infer-permitted-education-recommendation",
      priority: 100,
      when: [
        { type: "healthcare-professional", binding: "professional" },
        { type: "communication-permission", binding: "permission" },
        { type: "education-content", binding: "content" },
      ],
      condition: all(
        compare("equals", path("professional", "identityStatus"), literal("verified")),
        compare("equals", path("permission", "professionalId"), path("professional", "id")),
        compare("equals", path("permission", "status"), literal("active")),
        compare("equals", path("permission", "purpose"), literal("professional_education")),
        compare("equals", path("permission", "channel"), path("professional", "preferredChannel")),
        compare("equals", path("content", "specialty"), path("professional", "specialty")),
        compare("equals", path("content", "status"), literal("approved")),
        compare("equals", path("content", "purpose"), literal("professional_education")),
        {
          kind: "notExists",
          pattern: {
            type: "communication-suppression",
            binding: "suppression",
            where: all(
              compare("equals", path("suppression", "professionalId"), path("professional", "id")),
              compare("equals", path("suppression", "channel"), path("permission", "channel")),
              compare("equals", path("suppression", "campaignId"), path("content", "campaignId")),
            ),
          },
        },
      ),
      actions: [{
        kind: "inferFact",
        type: "professional-engagement-recommendation",
        data: {
          professionalId: { $path: "professional.id" },
          contentId: { $path: "content.id" },
          channel: { $path: "permission.channel" },
          campaignId: { $path: "content.campaignId" },
          purpose: "professional_education",
        },
      }],
    },
    {
      id: "queue-recommendation-for-review",
      priority: 50,
      when: [{ type: "professional-engagement-recommendation", binding: "recommendation" }],
      actions: [{
        kind: "emitCommand",
        type: "queueProfessionalEducationRecommendation",
        payload: {
          professionalId: { $path: "recommendation.professionalId" },
          contentId: { $path: "recommendation.contentId" },
          channel: { $path: "recommendation.channel" },
          campaignId: { $path: "recommendation.campaignId" },
          purpose: { $path: "recommendation.purpose" },
        },
      }],
    },
  ],
  queries: [{
    name: "recommendationsForProfessional",
    parameters: ["professionalId"],
    when: [{ type: "professional-engagement-recommendation", binding: "recommendation" }],
    condition: compare("equals", path("recommendation", "professionalId"), { kind: "parameter", name: "professionalId" }),
  }],
};
