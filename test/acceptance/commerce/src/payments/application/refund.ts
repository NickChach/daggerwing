// src/payments/application/refund.ts
import { refundWithProvider } from "../infrastructure/provider";
import { recordRefund } from "./audit";

export async function refund(id: string): Promise<void> {
	await refundWithProvider(id);
	await recordRefund(id);
}
