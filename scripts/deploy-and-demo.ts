import { network } from "hardhat";
import { parseUnits, formatUnits } from "viem";

async function main() {
  const { viem } = await network.connect();
  const [deployer, subscriber, provider] = await viem.getWalletClients();
  const publicClient = await viem.getPublicClient();

  console.log("Deployer:", deployer.account.address);
  console.log("Subscriber:", subscriber.account.address);
  console.log("Provider:", provider.account.address);

  const token = await viem.deployContract(
    "MockERC20",
    ["USD Coin", "USDC", 6],
    { client: { wallet: deployer } },
  );
  console.log("MockERC20:", token.address);

  const escrow = await viem.deployContract(
    "SubscriptionEscrow",
    [deployer.account.address],
    { client: { wallet: deployer } },
  );
  console.log("SubscriptionEscrow:", escrow.address);

  const deposit = parseUnits("30", 6);
  const billing = parseUnits("10", 6);

  await token.write.mint([subscriber.account.address, parseUnits("100", 6)], {
    client: { wallet: deployer },
  });

  const tokenAsSubscriber = await viem.getContractAt("MockERC20", token.address, {
    client: { wallet: subscriber },
  });
  await tokenAsSubscriber.write.approve([escrow.address, deposit]);

  const escrowAsSubscriber = await viem.getContractAt(
    "SubscriptionEscrow",
    escrow.address,
    { client: { wallet: subscriber } },
  );

  await escrowAsSubscriber.write.subscribe([
    token.address,
    provider.account.address,
    billing,
    deposit,
  ]);
  console.log("Subscribed:", formatUnits(deposit, 6), "USDC escrowed, billing", formatUnits(billing, 6), "/ period");

  const sub = await escrow.read.getSubscription([subscriber.account.address]);
  console.log("Subscription active:", sub[6]);
  console.log("Escrow balance:", formatUnits(sub[3], 6), "USDC");
  console.log("Next claim at (unix):", sub[7].toString());

  const providerBal = await token.read.balanceOf([provider.account.address]);
  console.log("Provider balance (before claim):", formatUnits(providerBal, 6), "USDC");

  const chainId = await publicClient.getChainId();
  console.log("Chain ID:", chainId);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
