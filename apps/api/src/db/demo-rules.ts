import type { DecisionTable, RuleSet } from "../core/index.js";
import { loanUnderwritingDefinition } from "./demo-loan-underwriting.js";
import { inferenceAndQueryDefinition } from "./demo-inference-and-query.js";
import { healthcareEngagementDefinition } from "./demo-healthcare-engagement.js";

export interface DemoRuleset {
  key: string;
  name: string;
  description: string;
  definition: RuleSet | DecisionTable;
}

export const demoRulesets: DemoRuleset[] = [
  {
    key: "customer-loyalty-pricing",
    name: "Customer loyalty pricing",
    description: "Infer loyalty discount entitlements, emit discount commands from supported conclusions, and query entitlements by customer.",
    definition: {
      id: "customer-loyalty-pricing",
      version: 1,
      operatorVersion: "v1",
      rules: [
        {
          id: "gold-customer-discount",
          priority: 100,
          when: [{ type: "customer", binding: "customer" }],
          condition: {
            kind: "compare",
            operator: "equals",
            left: { kind: "path", binding: "customer", path: "tier" },
            right: { kind: "literal", value: "gold" },
          },
          actions: [{
            kind: "inferFact",
            type: "loyalty-discount",
            data: { customerId: { $path: "customer.id" }, percentage: 15, tier: "gold" },
          }],
        },
        {
          id: "silver-customer-discount",
          priority: 80,
          when: [{ type: "customer", binding: "customer" }],
          condition: {
            kind: "compare",
            operator: "equals",
            left: { kind: "path", binding: "customer", path: "tier" },
            right: { kind: "literal", value: "silver" },
          },
          actions: [{
            kind: "inferFact",
            type: "loyalty-discount",
            data: { customerId: { $path: "customer.id" }, percentage: 8, tier: "silver" },
          }],
        },
        {
          id: "apply-inferred-loyalty-discount",
          priority: 60,
          when: [{ type: "loyalty-discount", binding: "discount" }],
          actions: [{
            kind: "emitCommand",
            type: "applyDiscount",
            payload: {
              customerId: { $path: "discount.customerId" },
              percentage: { $path: "discount.percentage" },
              reason: { $path: "discount.tier" },
            },
          }],
        },
      ],
      queries: [{
        name: "discountEntitlementsByCustomer",
        parameters: ["customerId"],
        when: [{ type: "loyalty-discount", binding: "discount" }],
        condition: {
          kind: "compare",
          operator: "equals",
          left: { kind: "path", binding: "discount", path: "customerId" },
          right: { kind: "parameter", name: "customerId" },
        },
      }],
    },
  },
  {
    key: "order-shipping",
    name: "Order shipping eligibility",
    description: "Infer a standard shipping quote from the subtotal, emit the rate command, and query quotes by order.",
    definition: {
      id: "order-shipping",
      version: 1,
      operatorVersion: "v1",
      rules: [
        {
          id: "free-shipping-threshold",
          priority: 100,
          when: [{ type: "order", binding: "order" }],
          condition: {
            kind: "compare",
            operator: "greaterThanOrEqual",
            left: { kind: "path", binding: "order", path: "subtotal" },
            right: { kind: "literal", value: 75 },
          },
          actions: [{
            kind: "inferFact",
            type: "shipping-quote",
            data: { orderId: { $path: "order.id" }, method: "standard", amount: 0, reason: "subtotal meets free-shipping threshold" },
          }],
        },
        {
          id: "standard-shipping-rate",
          priority: 50,
          when: [{ type: "order", binding: "order" }],
          condition: {
            kind: "compare",
            operator: "lessThan",
            left: { kind: "path", binding: "order", path: "subtotal" },
            right: { kind: "literal", value: 75 },
          },
          actions: [{
            kind: "inferFact",
            type: "shipping-quote",
            data: { orderId: { $path: "order.id" }, method: "standard", amount: 7.95, reason: "standard shipping rate" },
          }],
        },
        {
          id: "apply-inferred-shipping-quote",
          priority: 25,
          when: [{ type: "shipping-quote", binding: "quote" }],
          actions: [{
            kind: "emitCommand",
            type: "setShippingRate",
            payload: {
              orderId: { $path: "quote.orderId" },
              method: { $path: "quote.method" },
              amount: { $path: "quote.amount" },
              reason: { $path: "quote.reason" },
            },
          }],
        },
      ],
      queries: [{
        name: "shippingQuoteByOrder",
        parameters: ["orderId"],
        when: [{ type: "shipping-quote", binding: "quote" }],
        condition: {
          kind: "compare", operator: "equals",
          left: { kind: "path", binding: "quote", path: "orderId" },
          right: { kind: "parameter", name: "orderId" },
        },
      }],
    },
  },
  {
    key: "expense-approval",
    name: "Expense approval thresholds",
    description: "Infer approval routes from expense thresholds, dispatch approval commands, and query routes by expense ID.",
    definition: {
      id: "expense-approval",
      version: 1,
      operatorVersion: "v1",
      rules: [
        {
          id: "executive-expense-approval",
          priority: 100,
          when: [{ type: "expense", binding: "expense" }],
          condition: {
            kind: "compare",
            operator: "greaterThanOrEqual",
            left: { kind: "path", binding: "expense", path: "amount" },
            right: { kind: "literal", value: 5000 },
          },
          actions: [{
            kind: "inferFact",
            type: "expense-routing",
            data: { expenseId: { $path: "expense.id" }, outcome: "approval_required", approverRole: "executive", amount: { $path: "expense.amount" } },
          }],
        },
        {
          id: "manager-expense-approval",
          priority: 80,
          when: [{ type: "expense", binding: "expense" }],
          condition: {
            kind: "all",
            conditions: [
              {
                kind: "compare",
                operator: "greaterThanOrEqual",
                left: { kind: "path", binding: "expense", path: "amount" },
                right: { kind: "literal", value: 1000 },
              },
              {
                kind: "compare",
                operator: "lessThan",
                left: { kind: "path", binding: "expense", path: "amount" },
                right: { kind: "literal", value: 5000 },
              },
            ],
          },
          actions: [{
            kind: "inferFact",
            type: "expense-routing",
            data: { expenseId: { $path: "expense.id" }, outcome: "approval_required", approverRole: "manager", amount: { $path: "expense.amount" } },
          }],
        },
        {
          id: "small-expense-auto-approval",
          priority: 50,
          when: [{ type: "expense", binding: "expense" }],
          condition: {
            kind: "compare",
            operator: "lessThan",
            left: { kind: "path", binding: "expense", path: "amount" },
            right: { kind: "literal", value: 1000 },
          },
          actions: [{
            kind: "inferFact",
            type: "expense-routing",
            data: { expenseId: { $path: "expense.id" }, outcome: "approved", approverRole: "automatic", amount: { $path: "expense.amount" } },
          }],
        },
        {
          id: "auto-approve-routed-expense",
          priority: 30,
          when: [{ type: "expense-routing", binding: "route" }],
          condition: {
            kind: "compare", operator: "equals",
            left: { kind: "path", binding: "route", path: "outcome" },
            right: { kind: "literal", value: "approved" },
          },
          actions: [{ kind: "emitCommand", type: "approveExpense", payload: { expenseId: { $path: "route.expenseId" }, amount: { $path: "route.amount" }, reason: "below approval threshold" } }],
        },
        {
          id: "request-routed-expense-approval",
          priority: 20,
          when: [{ type: "expense-routing", binding: "route" }],
          condition: {
            kind: "compare", operator: "equals",
            left: { kind: "path", binding: "route", path: "outcome" },
            right: { kind: "literal", value: "approval_required" },
          },
          actions: [{ kind: "emitCommand", type: "requestApproval", payload: { expenseId: { $path: "route.expenseId" }, approverRole: { $path: "route.approverRole" }, amount: { $path: "route.amount" } } }],
        },
      ],
      queries: [{
        name: "expenseRouteById",
        parameters: ["expenseId"],
        when: [{ type: "expense-routing", binding: "route" }],
        condition: {
          kind: "compare", operator: "equals",
          left: { kind: "path", binding: "route", path: "expenseId" },
          right: { kind: "parameter", name: "expenseId" },
        },
      }],
    },
  },
  {
    key: "order-fulfillment",
    name: "Multi-factor order fulfillment",
    description: "Join order, customer, inventory, and fraud facts to infer priority-fulfillment readiness, dispatch eligible shipments, query conclusions, or create backorders.",
    definition: {
      id: "order-fulfillment",
      version: 1,
      operatorVersion: "v1",
      rules: [
        {
          id: "prepare-priority-fulfillment",
          priority: 100,
          when: [
            { type: "order", binding: "order" },
            { type: "customer", binding: "customer" },
            { type: "inventory", binding: "inventory" },
          ],
          condition: {
            kind: "all",
            conditions: [
              {
                kind: "compare",
                operator: "equals",
                left: { kind: "path", binding: "order", path: "customerId" },
                right: { kind: "path", binding: "customer", path: "id" },
              },
              {
                kind: "compare",
                operator: "equals",
                left: { kind: "path", binding: "order", path: "sku" },
                right: { kind: "path", binding: "inventory", path: "sku" },
              },
              {
                kind: "compare",
                operator: "lessThanOrEqual",
                left: { kind: "path", binding: "order", path: "quantity" },
                right: { kind: "path", binding: "inventory", path: "available" },
              },
              {
                kind: "compare",
                operator: "greaterThanOrEqual",
                left: { kind: "path", binding: "order", path: "subtotal" },
                right: { kind: "literal", value: 75 },
              },
              {
                kind: "any",
                conditions: [
                  {
                    kind: "compare",
                    operator: "equals",
                    left: { kind: "path", binding: "customer", path: "tier" },
                    right: { kind: "literal", value: "gold" },
                  },
                  {
                    kind: "compare",
                    operator: "equals",
                    left: { kind: "path", binding: "customer", path: "tier" },
                    right: { kind: "literal", value: "silver" },
                  },
                ],
              },
              {
                kind: "notExists",
                pattern: {
                  type: "fraud-review",
                  binding: "fraud",
                  where: {
                    kind: "compare",
                    operator: "equals",
                    left: { kind: "path", binding: "fraud", path: "orderId" },
                    right: { kind: "path", binding: "order", path: "id" },
                  },
                },
              },
            ],
          },
          actions: [{
            kind: "inferFact",
            type: "priority-fulfillment-ready",
            data: {
              orderId: { $path: "order.id" },
              customerId: { $path: "customer.id" },
              warehouseId: { $path: "inventory.warehouseId" },
              serviceLevel: "priority",
            },
          }],
        },
        {
          id: "dispatch-priority-fulfillment",
          priority: 90,
          when: [{ type: "priority-fulfillment-ready", binding: "fulfillment" }],
          actions: [{
            kind: "emitCommand",
            type: "dispatchOrder",
            payload: {
              orderId: { $path: "fulfillment.orderId" },
              customerId: { $path: "fulfillment.customerId" },
              warehouseId: { $path: "fulfillment.warehouseId" },
              serviceLevel: { $path: "fulfillment.serviceLevel" },
            },
          }],
        },
        {
          id: "backorder-out-of-stock-item",
          priority: 50,
          when: [
            { type: "order", binding: "order" },
            { type: "inventory", binding: "inventory" },
          ],
          condition: {
            kind: "all",
            conditions: [
              {
                kind: "compare",
                operator: "equals",
                left: { kind: "path", binding: "order", path: "sku" },
                right: { kind: "path", binding: "inventory", path: "sku" },
              },
              {
                kind: "compare",
                operator: "greaterThan",
                left: { kind: "path", binding: "order", path: "quantity" },
                right: { kind: "path", binding: "inventory", path: "available" },
              },
            ],
          },
          actions: [{
            kind: "emitCommand",
            type: "createBackorder",
            payload: {
              orderId: { $path: "order.id" },
              sku: { $path: "order.sku" },
              requested: { $path: "order.quantity" },
              available: { $path: "inventory.available" },
            },
          }],
        },
      ],
      queries: [{
        name: "priorityFulfillmentByOrder",
        parameters: ["orderId"],
        when: [{ type: "priority-fulfillment-ready", binding: "fulfillment" }],
        condition: {
          kind: "compare", operator: "equals",
          left: { kind: "path", binding: "fulfillment", path: "orderId" },
          right: { kind: "parameter", name: "orderId" },
        },
      }],
    },
  },
  {
    key: "loan-underwriting",
    name: "Loan underwriting workflow",
    description: "Make explainable approve, decline, or manual-review decisions from linked applicant, application, credit, identity, product, and fraud facts.",
    definition: loanUnderwritingDefinition,
  },
  {
    key: "decision-table-shipping-rates",
    name: "Shipping rates decision table",
    description: "Select a shipping rate by region and subtotal using a prioritized native decision table.",
    definition: {
      kind: "decisionTable",
      id: "decision-table-shipping-rates",
      version: 1,
      operatorVersion: "v1",
      hitPolicy: "first",
      factType: "order",
      binding: "order",
      columns: [
        { id: "region", path: "region", operator: "equals" },
        { id: "subtotal", path: "subtotal", operator: "greaterThanOrEqual" },
      ],
      rows: [
        {
          id: "north-free-shipping",
          cells: ["north", 75],
          commandType: "setShippingRate",
          payload: { orderId: { $path: "order.id" }, method: "standard", amount: 0, reason: "north-region free-shipping threshold met" },
        },
        {
          id: "north-standard-shipping",
          cells: ["north", 0],
          commandType: "setShippingRate",
          payload: { orderId: { $path: "order.id" }, method: "standard", amount: 4.95, reason: "north-region standard rate" },
        },
        {
          id: "other-region-standard-shipping",
          cells: [{ kind: "any" }, 0],
          commandType: "setShippingRate",
          payload: { orderId: { $path: "order.id" }, method: "standard", amount: 7.95, reason: "standard regional rate" },
        },
      ],
    },
  },
  {
    key: "decision-table-expense-routing",
    name: "Expense routing decision table",
    description: "Route expenses to automatic, manager, or executive approval with ordered amount thresholds.",
    definition: {
      kind: "decisionTable",
      id: "decision-table-expense-routing",
      version: 1,
      operatorVersion: "v1",
      hitPolicy: "first",
      factType: "expense",
      binding: "expense",
      columns: [{ id: "amount", path: "amount", operator: "greaterThanOrEqual" }],
      rows: [
        {
          id: "executive-approval",
          cells: [5000],
          commandType: "requestApproval",
          payload: { expenseId: { $path: "expense.id" }, approverRole: "executive", reason: "expense is at least 5000" },
        },
        {
          id: "manager-approval",
          cells: [1000],
          commandType: "requestApproval",
          payload: { expenseId: { $path: "expense.id" }, approverRole: "manager", reason: "expense is at least 1000" },
        },
        {
          id: "automatic-approval",
          cells: [0],
          commandType: "approveExpense",
          payload: { expenseId: { $path: "expense.id" }, reason: "expense is below the approval threshold" },
        },
      ],
    },
  },
  {
    key: "customer-eligibility",
    name: "Customer eligibility inference and query",
    description: "Infer eligibility and discounts, retract conclusions when customer support is removed, and query discounts by customer.",
    definition: inferenceAndQueryDefinition,
  },
  {
    key: "hcp-education-omnichannel",
    name: "HCP education omnichannel recommendation",
    description: "Queue approved professional education recommendations only for verified healthcare professionals with active purpose- and channel-specific permission and no matching suppression.",
    definition: healthcareEngagementDefinition,
  },
];
