import type { RuleSet } from "../core/index.js";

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
];
