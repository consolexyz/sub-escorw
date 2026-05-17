import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

export default buildModule("SubscriptionEscrowModule", (m) => {
  const initialOwner = m.getAccount(0);

  const escrow = m.contract("SubscriptionEscrow", [initialOwner]);

  return { escrow };
});
