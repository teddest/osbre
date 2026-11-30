import type { RuleSet } from "../core/index.js";
import { loanUnderwritingDefinition } from "./demo-loan-underwriting.js";

export interface DemoRuleset {
  key: string;
  name: string;
  description: string;
  definition: RuleSet;
}

export const demoRulesets: DemoRuleset[] = [
  {
    key: "customer-loyalty-pricing",
    name: "Customer loyalty pricing",
    description: "Apply tier-based discounts to eligible customer orders.",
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
            kind: "emitCommand",
            type: "applyDiscount",
            payload: {
              customerId: { $path: "customer.id" },
              percentage: 15,
              reason: "gold loyalty tier",
            },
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
            kind: "emitCommand",
            type: "applyDiscount",
            payload: {
              customerId: { $path: "customer.id" },
              percentage: 8,
              reason: "silver loyalty tier",
            },
          }],
        },
      ],
    },
  },
  {
    key: "order-shipping",
    name: "Order shipping eligibility",
    description: "Offer free standard shipping above the order-value threshold.",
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
            kind: "emitCommand",
            type: "setShippingRate",
            payload: {
              orderId: { $path: "order.id" },
              method: "standard",
              amount: 0,
              reason: "subtotal meets free-shipping threshold",
            },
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
            kind: "emitCommand",
            type: "setShippingRate",
            payload: {
              orderId: { $path: "order.id" },
              method: "standard",
              amount: 7.95,
              reason: "standard shipping rate",
            },
          }],
        },
      ],
    },
  },
  {
    key: "expense-approval",
    name: "Expense approval thresholds",
    description: "Route expenses for approval based on their amount.",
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
            kind: "emitCommand",
            type: "requestApproval",
            payload: {
              expenseId: { $path: "expense.id" },
              approverRole: "executive",
              reason: "expense is at least 5000",
            },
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
            kind: "emitCommand",
            type: "requestApproval",
            payload: {
              expenseId: { $path: "expense.id" },
              approverRole: "manager",
              reason: "expense is at least 1000",
            },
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
            kind: "emitCommand",
            type: "approveExpense",
            payload: {
              expenseId: { $path: "expense.id" },
              reason: "expense is below the approval threshold",
            },
          }],
        },
      ],
    },
  },
  {
    key: "order-fulfillment",
    name: "Multi-factor order fulfillment",
    description: "Join order, customer, inventory, and fraud facts to prioritize eligible shipments or create backorders.",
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
            kind: "assertFact",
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
    },
  },
  {
    key: "loan-underwriting",
    name: "Loan underwriting workflow",
    description: "Make explainable approve, decline, or manual-review decisions from linked applicant, application, credit, identity, product, and fraud facts.",
    definition: loanUnderwritingDefinition,
  },
];
