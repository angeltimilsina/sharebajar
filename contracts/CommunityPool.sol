// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.28;

interface IERC20 {
    function transfer(address to, uint256 value) external returns (bool);
    function transferFrom(address from, address to, uint256 value) external returns (bool);
    function balanceOf(address who) external view returns (uint256);
}

/// @title CommunityPool — milestone escrow for a BAJAR community pool.
/// @notice Contributors deposit a stablecoin (e.g. USDC) toward a stated goal.
///         Nobody can take the funds at will:
///         - The beneficiary (the project's creator) receives money only one
///           milestone at a time, after `threshold` of the independent signers
///           approve that milestone on-chain. The beneficiary can't be a signer.
///         - If the goal isn't reached by the deadline, every contributor can
///           pull back exactly what they put in.
///         - Signers can cancel (same threshold); contributors then pull back a
///           pro-rata share of everything not yet released.
///         No owner, no admin, no upgrade path, no fee, no way to change terms after deployment.
///         Contributions are not investments: the contract promises no return, only the refund rules above.
contract CommunityPool {
    enum State { Funding, Funded, Failed, Cancelled, Completed }

    IERC20 public immutable token;
    address public immutable beneficiary;
    uint256 public immutable goal;      // hard cap: contributions stop at the goal
    uint64 public immutable deadline;   // unix seconds
    uint256 public immutable threshold; // approvals needed (release or cancel)

    address[] private _signers;
    mapping(address => bool) public isSigner;
    uint16[] private _milestoneBps;     // share of the raised total per milestone, sums to 10_000

    uint256 public totalRaised;
    uint256 public totalReleased;
    uint256 public nextMilestone;       // milestones release strictly in order
    bool public cancelled;
    uint256 public refundBase;          // unreleased funds when cancelled (pro-rata refunds)
    mapping(address => uint256) public contributionOf;
    mapping(address => bool) public refunded;
    uint256 public contributorCount;

    // milestone index => signer => approved
    mapping(uint256 => mapping(address => bool)) public releaseApprovedBy;
    mapping(uint256 => uint256) public releaseApprovals;
    mapping(address => bool) public cancelApprovedBy;
    uint256 public cancelApprovals;

    uint256 private _lock = 1;

    event Contributed(address indexed contributor, uint256 amount, uint256 totalRaised);
    event ReleaseApproved(uint256 indexed milestone, address indexed signer, uint256 approvals);
    event MilestoneReleased(uint256 indexed milestone, address indexed beneficiary, uint256 amount);
    event CancelApproved(address indexed signer, uint256 approvals);
    event Cancelled(uint256 refundBase);
    event Refunded(address indexed contributor, uint256 amount);

    modifier nonReentrant() {
        require(_lock == 1, "reentrant");
        _lock = 2;
        _;
        _lock = 1;
    }

    modifier onlySigner() {
        require(isSigner[msg.sender], "not signer");
        _;
    }

    constructor(
        address token_,
        address beneficiary_,
        address[] memory signers_,
        uint256 threshold_,
        uint256 goal_,
        uint64 deadline_,
        uint16[] memory milestoneBps_
    ) {
        require(token_ != address(0) && beneficiary_ != address(0), "zero address");
        require(goal_ > 0, "goal");
        require(deadline_ > block.timestamp, "deadline");
        require(signers_.length > 0 && signers_.length <= 15, "signers");
        require(threshold_ > 0 && threshold_ <= signers_.length, "threshold");
        require(milestoneBps_.length > 0 && milestoneBps_.length <= 20, "milestones");
        for (uint256 i = 0; i < signers_.length; i++) {
            address s = signers_[i];
            require(s != address(0), "zero signer");
            require(s != beneficiary_, "beneficiary can't sign");
            require(!isSigner[s], "duplicate signer");
            isSigner[s] = true;
            _signers.push(s);
        }
        uint256 sum;
        for (uint256 i = 0; i < milestoneBps_.length; i++) {
            require(milestoneBps_[i] > 0, "empty milestone");
            sum += milestoneBps_[i];
            _milestoneBps.push(milestoneBps_[i]);
        }
        require(sum == 10_000, "milestones must total 100%");
        token = IERC20(token_);
        beneficiary = beneficiary_;
        threshold = threshold_;
        goal = goal_;
        deadline = deadline_;
    }

    // ── Views ─────────────────────────────────────────────────────────────

    function signers() external view returns (address[] memory) { return _signers; }
    function milestoneBps() external view returns (uint16[] memory) { return _milestoneBps; }
    function milestoneCount() external view returns (uint256) { return _milestoneBps.length; }

    function state() public view returns (State) {
        if (cancelled) return State.Cancelled;
        if (totalRaised >= goal) return nextMilestone == _milestoneBps.length ? State.Completed : State.Funded;
        if (block.timestamp >= deadline) return State.Failed;
        return State.Funding;
    }

    /// @notice Amount the given milestone releases (the last one takes any rounding remainder).
    function milestoneAmount(uint256 i) public view returns (uint256) {
        require(i < _milestoneBps.length, "milestone");
        if (i == _milestoneBps.length - 1) {
            uint256 before;
            for (uint256 j = 0; j < i; j++) before += (totalRaised * _milestoneBps[j]) / 10_000;
            return totalRaised - before;
        }
        return (totalRaised * _milestoneBps[i]) / 10_000;
    }

    /// @notice What `who` can reclaim right now (0 if not refundable).
    function refundableOf(address who) public view returns (uint256) {
        if (refunded[who]) return 0;
        State s = state();
        if (s == State.Failed) return contributionOf[who];
        if (s == State.Cancelled) return (contributionOf[who] * refundBase) / totalRaised;
        return 0;
    }

    // ── Contributors ──────────────────────────────────────────────────────

    /// @notice Contribute `amount` (approve this contract on the token first). Stops at the goal.
    function contribute(uint256 amount) external nonReentrant {
        require(state() == State.Funding, "not funding");
        require(amount > 0, "amount");
        require(totalRaised + amount <= goal, "exceeds goal");
        if (contributionOf[msg.sender] == 0) contributorCount += 1;
        contributionOf[msg.sender] += amount;
        totalRaised += amount;
        _pull(msg.sender, amount);
        emit Contributed(msg.sender, amount, totalRaised);
    }

    /// @notice Reclaim your contribution after a failed or cancelled pool.
    function refund() external nonReentrant {
        uint256 amount = refundableOf(msg.sender);
        require(amount > 0, "nothing to refund");
        refunded[msg.sender] = true;
        _push(msg.sender, amount);
        emit Refunded(msg.sender, amount);
    }

    // ── Signers ───────────────────────────────────────────────────────────

    /// @notice Approve releasing the next milestone; releases automatically at the threshold.
    function approveRelease(uint256 milestone) external onlySigner nonReentrant {
        require(state() == State.Funded, "not funded");
        require(milestone == nextMilestone, "out of order");
        require(!releaseApprovedBy[milestone][msg.sender], "already approved");
        releaseApprovedBy[milestone][msg.sender] = true;
        uint256 n = ++releaseApprovals[milestone];
        emit ReleaseApproved(milestone, msg.sender, n);
        if (n >= threshold) {
            uint256 amount = milestoneAmount(milestone);
            nextMilestone = milestone + 1;
            totalReleased += amount;
            _push(beneficiary, amount);
            emit MilestoneReleased(milestone, beneficiary, amount);
        }
    }

    /// @notice Approve cancelling the pool; at the threshold, unreleased funds become refundable pro-rata.
    function approveCancel() external onlySigner nonReentrant {
        State s = state();
        require(s == State.Funding || s == State.Funded, "can't cancel");
        require(!cancelApprovedBy[msg.sender], "already approved");
        cancelApprovedBy[msg.sender] = true;
        uint256 n = ++cancelApprovals;
        emit CancelApproved(msg.sender, n);
        if (n >= threshold) {
            cancelled = true;
            refundBase = totalRaised - totalReleased;
            emit Cancelled(refundBase);
        }
    }

    // ── Token transfers (tolerates tokens that return no bool) ────────────

    function _pull(address from, uint256 amount) private {
        (bool ok, bytes memory data) = address(token).call(abi.encodeWithSelector(IERC20.transferFrom.selector, from, address(this), amount));
        require(ok && (data.length == 0 || abi.decode(data, (bool))), "transferFrom failed");
    }

    function _push(address to, uint256 amount) private {
        (bool ok, bytes memory data) = address(token).call(abi.encodeWithSelector(IERC20.transfer.selector, to, amount));
        require(ok && (data.length == 0 || abi.decode(data, (bool))), "transfer failed");
    }
}
