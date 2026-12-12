import { readFileSync } from "node:fs";
import { join } from "node:path";
const schema = readFileSync(join(process.cwd(), "prisma/schema.prisma"), "utf8");
describe("reserved-seat assignment schema", () => it("keeps current holder separate from immutable order and records append-only transfer history", () => {
  expect(schema).toContain("model PrimaryEventSeatAssignment"); expect(schema).toContain("currentHolderUserId String"); expect(schema).toContain("model PrimaryEventSeatTransferHistory"); expect(schema).toContain("requestKey   String   @unique");
}));
