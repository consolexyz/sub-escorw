// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";

/**
 * @title SubscriptionEscrow
 * @notice Escrows ERC20 subscription funds and releases them to a provider on a fixed 30-day schedule.
 * @dev
 * - Subscriber deposits tokens via {subscribe}.
 * - Provider claims exactly one billing amount per billing period via {claim}.
 * - Subscriber can cancel anytime to receive the unused balance via {cancel}.
 * - Owner can pause/unpause subscription creation and claims in emergencies.
 */
contract SubscriptionEscrow is Ownable, ReentrancyGuard, Pausable {
    using SafeERC20 for IERC20;

    /// @notice Fixed billing period (30 days).
    uint256 public constant BILLING_PERIOD = 30 days;

    error InvalidAddress();
    error InvalidAmount();
    error AlreadyActiveSubscription();
    error SubscriptionNotActive();
    error NotProvider();
    error ClaimTooEarly(uint256 nextClaimAt);
    error InsufficientBalance(uint256 available, uint256 required);

    /**
     * @notice Subscription state for a subscriber.
     * @dev Balance is stored as the actual amount received (fee-on-transfer safe).
     */
    struct Subscription {
        address provider;
        address token;
        uint256 billingAmount;
        uint256 balance;
        uint64 startedAt;
        uint64 lastClaimAt;
        bool active;
    }

    mapping(address subscriber => Subscription) private _subscriptions;

    event Subscribed(
        address indexed subscriber,
        address indexed provider,
        address indexed token,
        uint256 billingAmount,
        uint256 depositedAmount,
        uint256 startedAt
    );

    event Claimed(
        address indexed subscriber,
        address indexed provider,
        address indexed token,
        uint256 amount,
        uint256 claimedAt,
        uint256 nextClaimAt,
        uint256 remainingBalance
    );

    event Cancelled(
        address indexed subscriber,
        address indexed provider,
        address indexed token,
        uint256 refundedAmount,
        uint256 cancelledAt
    );

    constructor(address initialOwner) Ownable(initialOwner) {}

    /**
     * @notice Create a new subscription by depositing ERC20 tokens into escrow.
     * @param token The ERC20 token address (e.g., USDC).
     * @param provider The service provider entitled to monthly claims.
     * @param billingAmount The amount claimable per billing period.
     * @param depositAmount The amount to escrow upfront (must be >= billingAmount).
     */
    function subscribe(
        address token,
        address provider,
        uint256 billingAmount,
        uint256 depositAmount
    ) external whenNotPaused nonReentrant {
        if (token == address(0) || provider == address(0))
            revert InvalidAddress();
        if (billingAmount == 0 || depositAmount == 0) revert InvalidAmount();

        Subscription storage existing = _subscriptions[msg.sender];
        if (existing.active) revert AlreadyActiveSubscription();

        IERC20 erc20 = IERC20(token);

        uint256 beforeBal = erc20.balanceOf(address(this));
        erc20.safeTransferFrom(msg.sender, address(this), depositAmount);
        uint256 received = erc20.balanceOf(address(this)) - beforeBal;

        if (received < billingAmount) {
            revert InsufficientBalance(received, billingAmount);
        }

        uint64 nowTs = uint64(block.timestamp);
        _subscriptions[msg.sender] = Subscription({
            provider: provider,
            token: token,
            billingAmount: billingAmount,
            balance: received,
            startedAt: nowTs,
            lastClaimAt: nowTs,
            active: true
        });

        emit Subscribed(
            msg.sender,
            provider,
            token,
            billingAmount,
            received,
            nowTs
        );
    }

    /**
     * @notice Claim one billing amount for a subscriber (callable by that subscriber's provider).
     * @dev First claim is available 30 days after subscription starts.
     * @param subscriber The subscriber whose subscription is being claimed against.
     */
    function claim(address subscriber) external whenNotPaused nonReentrant {
        Subscription storage sub = _subscriptions[subscriber];
        if (!sub.active) revert SubscriptionNotActive();
        if (msg.sender != sub.provider) revert NotProvider();

        uint256 next = uint256(sub.lastClaimAt) + BILLING_PERIOD;
        if (block.timestamp < next) revert ClaimTooEarly(next);

        uint256 amount = sub.billingAmount;
        if (sub.balance < amount)
            revert InsufficientBalance(sub.balance, amount);

        sub.lastClaimAt = uint64(block.timestamp);
        sub.balance -= amount;

        // Auto-inactivate once no further full billing amount can be claimed.
        if (sub.balance < sub.billingAmount) {
            sub.active = false;
        }

        IERC20(sub.token).safeTransfer(sub.provider, amount);

        uint256 nextClaimAt = sub.active
            ? uint256(sub.lastClaimAt) + BILLING_PERIOD
            : 0;

        emit Claimed(
            subscriber,
            sub.provider,
            sub.token,
            amount,
            block.timestamp,
            nextClaimAt,
            sub.balance
        );
    }

    /**
     * @notice Cancel your active subscription and refund unused funds.
     * @dev Allowed even while paused so subscribers can always recover funds.
     */
    function cancel() external nonReentrant {
        Subscription storage sub = _subscriptions[msg.sender];
        if (!sub.active) revert SubscriptionNotActive();

        sub.active = false;

        uint256 refundAmount = sub.balance;
        sub.balance = 0;

        IERC20(sub.token).safeTransfer(msg.sender, refundAmount);

        emit Cancelled(
            msg.sender,
            sub.provider,
            sub.token,
            refundAmount,
            block.timestamp
        );
    }

    /**
     * @notice Pause subscription creation and provider claims.
     */
    function pause() external onlyOwner {
        _pause();
    }

    /**
     * @notice Unpause subscription creation and provider claims.
     */
    function unpause() external onlyOwner {
        _unpause();
    }

    /**
     * @notice Returns a subscriber's subscription details.
     */
    function getSubscription(
        address subscriber
    )
        external
        view
        returns (
            address provider,
            address token,
            uint256 billingAmount,
            uint256 balance,
            uint256 startedAt,
            uint256 lastClaimAt,
            bool active,
            uint256 nextClaimAt
        )
    {
        Subscription storage sub = _subscriptions[subscriber];

        provider = sub.provider;
        token = sub.token;
        billingAmount = sub.billingAmount;
        balance = sub.balance;
        startedAt = sub.startedAt;
        lastClaimAt = sub.lastClaimAt;
        active = sub.active;

        nextClaimAt = (sub.active)
            ? uint256(sub.lastClaimAt) + BILLING_PERIOD
            : 0;
    }
}
