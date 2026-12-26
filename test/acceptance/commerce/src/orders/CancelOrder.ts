// src/orders/CancelOrder.ts
import { refund } from "../payments/index";

export async function cancelOrder(id: string) {
	await refund(id);
}
