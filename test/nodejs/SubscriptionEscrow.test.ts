import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";

import { network } from "hardhat";
import { parseUnits } from "viem";

async function expectRevert(promise: Promise<unknown>, messagePart?: RegExp) {
    await assert.rejects(promise, (err: any) => {
        const msg = String(err?.message ?? err);
        return messagePart ? messagePart.test(msg) : true;
    });
}

describe("SubscriptionEscrow", async () => {
    const { viem } = await network.connect();
    const testClient = await viem.getTestClient();

    const billingPeriod = 30 * 24 * 60 * 60;

    async function increaseTime(seconds: number) {
        await testClient.request({ method: "evm_increaseTime", params: [seconds] });
        await testClient.request({ method: "evm_mine", params: [] });
    }

    let owner: any;
    let subscriber: any;
    let provider: any;

    let token: any;
    let escrow: any;
    let escrowAsSubscriber: any;
    let escrowAsProvider: any;

    beforeEach(async () => {
        [owner, subscriber, provider] = await viem.getWalletClients();

        token = await viem.deployContract(
            "MockERC20",
            ["USD Coin", "USDC", 6],
            { client: { wallet: owner } },
        );

        escrow = await viem.deployContract(
            "SubscriptionEscrow",
            [owner.account.address],
            { client: { wallet: owner } },
        );

        escrowAsSubscriber = await viem.getContractAt(
            "SubscriptionEscrow",
            escrow.address,
            { client: { wallet: subscriber } },
        );

        escrowAsProvider = await viem.getContractAt(
            "SubscriptionEscrow",
            escrow.address,
            { client: { wallet: provider } },
        );

        // Fund subscriber
        await token.write.mint([subscriber.account.address, parseUnits("1000", 6)]);

        // Approve escrow
        const tokenAsSubscriber = await viem.getContractAt(
            "MockERC20",
            token.address,
            { client: { wallet: subscriber } },
        );

        await tokenAsSubscriber.write.approve([escrow.address, parseUnits("1000", 6)]);
    });

    it("subscribes, enforces 30-day claim schedule, and lets provider claim", async () => {
        const billingAmount = parseUnits("10", 6);
        const depositAmount = parseUnits("35", 6);

        await escrowAsSubscriber.write.subscribe([
            token.address,
            provider.account.address,
            billingAmount,
            depositAmount,
        ]);

        // Too early
        await expectRevert(
            escrowAsProvider.write.claim([subscriber.account.address]),
            /ClaimTooEarly|too early/i,
        );

        await increaseTime(billingPeriod);

        const providerBalBefore = await token.read.balanceOf([provider.account.address]);

        await escrowAsProvider.write.claim([subscriber.account.address]);

        const providerBalAfter = await token.read.balanceOf([provider.account.address]);
        assert.equal(providerBalAfter - providerBalBefore, billingAmount);

        const sub = await escrow.read.getSubscription([subscriber.account.address]);
        assert.equal(sub[6], true); // active
        assert.equal(sub[3], depositAmount - billingAmount); // remaining balance
    });

    it("allows subscriber to cancel and receive unused funds (even if paused)", async () => {
        const billingAmount = parseUnits("10", 6);
        const depositAmount = parseUnits("25", 6);

        await escrowAsSubscriber.write.subscribe([
            token.address,
            provider.account.address,
            billingAmount,
            depositAmount,
        ]);

        await escrow.write.pause();

        const subscriberBalBefore = await token.read.balanceOf([subscriber.account.address]);

        await escrowAsSubscriber.write.cancel();

        const subscriberBalAfter = await token.read.balanceOf([subscriber.account.address]);
        assert.equal(subscriberBalAfter - subscriberBalBefore, depositAmount);

        const sub = await escrow.read.getSubscription([subscriber.account.address]);
        assert.equal(sub[6], false); // inactive
        assert.equal(sub[3], 0n); // zero balance
    });

    it("blocks subscribe/claim while paused", async () => {
        await escrow.write.pause();

        const billingAmount = parseUnits("10", 6);
        const depositAmount = parseUnits("25", 6);

        await expectRevert(
            escrowAsSubscriber.write.subscribe([
                token.address,
                provider.account.address,
                billingAmount,
                depositAmount,
            ]),
            /EnforcedPause|paused/i,
        );

        await escrow.write.unpause();

        await escrowAsSubscriber.write.subscribe([
            token.address,
            provider.account.address,
            billingAmount,
            depositAmount,
        ]);

        await increaseTime(billingPeriod);

        await escrow.write.pause();

        await expectRevert(
            escrowAsProvider.write.claim([subscriber.account.address]),
            /EnforcedPause|paused/i,
        );
    });

    it("auto-inactivates once balance is below billing amount", async () => {
        const billingAmount = parseUnits("10", 6);
        const depositAmount = parseUnits("20", 6);

        await escrowAsSubscriber.write.subscribe([
            token.address,
            provider.account.address,
            billingAmount,
            depositAmount,
        ]);

        await increaseTime(billingPeriod);
        await escrowAsProvider.write.claim([subscriber.account.address]);

        await increaseTime(billingPeriod);
        await escrowAsProvider.write.claim([subscriber.account.address]);

        const sub = await escrow.read.getSubscription([subscriber.account.address]);
        assert.equal(sub[6], false); // inactive
        assert.equal(sub[3], 0n); // no remaining balance
    });
});
