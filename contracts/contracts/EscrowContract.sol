// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {PaymentLedger} from "./PaymentLedger.sol";

/// @notice Milestone escrow with peer arbitration. There is no owner and no admin function.
contract EscrowContract is ReentrancyGuard {
    enum MilestoneStatus { PENDING, SUBMITTED, REVISION_REQUESTED, APPROVED }
    enum State { ACTIVE, DISPUTED, COMPLETED, RESOLVED }
    enum Verdict { RELEASE, REFUND, SPLIT }

    struct Escrow {
        address client;
        address freelancer;
        bytes32 jobRef;
        uint256 total;
        uint256 released;
        uint256 refunded;
        uint256 approvedCount;
        uint256 milestoneCount;
        State state;
        uint64 disputedAt;
    }

    /// @dev Up to three arbiters vote; two matching votes decide.
    uint256 public constant PANEL = 3;
    uint256 public constant MAJORITY = 2;
    /// @dev Voting closes after this; settleExpired() then splits the funds.
    uint64 public constant DISPUTE_WINDOW = 30 days;

    PaymentLedger public immutable ledger;
    uint256 public immutable minCompleted;
    uint256 public escrowCount;

    mapping(uint256 => Escrow) private _escrows;
    mapping(uint256 => uint256[]) private _amounts;
    mapping(uint256 => mapping(uint256 => MilestoneStatus)) private _statuses;
    mapping(uint256 => uint256) public votesCast;
    mapping(uint256 => mapping(Verdict => uint256)) public tally;
    mapping(uint256 => mapping(address => bool)) public hasVoted;
    mapping(bytes32 => bool) public funded; // keccak(client, jobRef): blocks double funding
    mapping(address => uint64) public arbiterSince; // 0 = not available
    mapping(address => uint256) public completedCount;
    mapping(address => uint256) public pendingWithdrawals;

    event EscrowLocked(uint256 indexed id, bytes32 indexed jobRef, address indexed client, address freelancer, uint256 total);
    event MilestoneDelivered(uint256 indexed id, uint256 index);
    event RevisionRequested(uint256 indexed id, uint256 index);
    event MilestoneApproved(uint256 indexed id, uint256 index, uint256 amount);
    event DisputeRaised(uint256 indexed id, address indexed by, uint256 frozen);
    event VoteCast(uint256 indexed id, address indexed arbiter, Verdict verdict);
    event DisputeResolved(uint256 indexed id, Verdict verdict, uint256 toFreelancer, uint256 toClient, bool expired);
    event ArbiterAvailability(address indexed who, bool available);

    error BadInput();
    error NotAllowed();
    error WrongState();

    constructor(uint256 _minCompleted) {
        ledger = new PaymentLedger();
        minCompleted = _minCompleted;
    }

    modifier inState(uint256 id, State s) {
        if (_escrows[id].client == address(0) || _escrows[id].state != s) revert WrongState();
        _;
    }

    function lockFunds(bytes32 jobRef, address freelancer, uint256[] calldata amounts)
        external
        payable
        nonReentrant
        returns (uint256 id)
    {
        uint256 n = amounts.length;
        if (n == 0 || n > 10 || freelancer == address(0) || freelancer == msg.sender) revert BadInput();
        uint256 sum;
        for (uint256 i; i < n; ++i) {
            if (amounts[i] == 0) revert BadInput();
            sum += amounts[i];
        }
        if (sum != msg.value || sum < 0.001 ether) revert BadInput();
        bytes32 key = keccak256(abi.encode(msg.sender, jobRef));
        if (funded[key]) revert WrongState();
        funded[key] = true;

        id = ++escrowCount;
        Escrow storage e = _escrows[id];
        e.client = msg.sender;
        e.freelancer = freelancer;
        e.jobRef = jobRef;
        e.total = sum;
        e.milestoneCount = n;
        _amounts[id] = amounts;

        emit EscrowLocked(id, jobRef, msg.sender, freelancer, sum);
        ledger.record(id, PaymentLedger.Kind.LOCK, msg.sender, address(this), sum, 0);
    }

    function deliverMilestone(uint256 id, uint256 index) external inState(id, State.ACTIVE) {
        Escrow storage e = _escrows[id];
        if (msg.sender != e.freelancer) revert NotAllowed();
        // Milestone N stays locked until N-1 is approved.
        if (index != e.approvedCount || _statuses[id][index] == MilestoneStatus.SUBMITTED) revert WrongState();
        _statuses[id][index] = MilestoneStatus.SUBMITTED;
        emit MilestoneDelivered(id, index);
    }

    function requestRevision(uint256 id, uint256 index) external inState(id, State.ACTIVE) {
        if (msg.sender != _escrows[id].client) revert NotAllowed();
        if (_statuses[id][index] != MilestoneStatus.SUBMITTED) revert WrongState();
        _statuses[id][index] = MilestoneStatus.REVISION_REQUESTED;
        emit RevisionRequested(id, index);
    }

    function approveMilestone(uint256 id, uint256 index) external nonReentrant inState(id, State.ACTIVE) {
        Escrow storage e = _escrows[id];
        if (msg.sender != e.client) revert NotAllowed();
        if (index != e.approvedCount || _statuses[id][index] != MilestoneStatus.SUBMITTED) revert WrongState();

        uint256 amount = _amounts[id][index];
        _statuses[id][index] = MilestoneStatus.APPROVED;
        e.approvedCount++;
        e.released += amount;
        if (e.approvedCount == e.milestoneCount) {
            e.state = State.COMPLETED;
            completedCount[e.client]++;
            completedCount[e.freelancer]++;
        }
        emit MilestoneApproved(id, index, amount);
        ledger.record(id, PaymentLedger.Kind.RELEASE, address(this), e.freelancer, amount, index);
        _pay(e.freelancer, amount);
    }

    function raiseDispute(uint256 id) external inState(id, State.ACTIVE) {
        Escrow storage e = _escrows[id];
        if (msg.sender != e.client && msg.sender != e.freelancer) revert NotAllowed();
        e.state = State.DISPUTED;
        e.disputedAt = uint64(block.timestamp);
        emit DisputeRaised(id, msg.sender, e.total - e.released);
    }

    function setArbiterAvailability(bool available) external {
        if (!available) arbiterSince[msg.sender] = 0;
        else if (arbiterSince[msg.sender] == 0) arbiterSince[msg.sender] = uint64(block.timestamp);
        emit ArbiterAvailability(msg.sender, available);
    }

    /// @notice Whether `who` can vote now: opted in before the dispute, not a party, not voted yet, window still open.
    function isEligibleArbiter(uint256 id, address who) public view returns (bool) {
        Escrow storage e = _escrows[id];
        uint64 since = arbiterSince[who];
        return e.state == State.DISPUTED && who != e.client && who != e.freelancer && since != 0
            && since < e.disputedAt && completedCount[who] >= minCompleted && !hasVoted[id][who]
            && block.timestamp <= e.disputedAt + DISPUTE_WINDOW;
    }

    /// @notice Two matching votes settle the dispute at once. Three different votes settle it as a split.
    function castVote(uint256 id, Verdict verdict) external nonReentrant inState(id, State.DISPUTED) {
        if (!isEligibleArbiter(id, msg.sender)) revert NotAllowed();
        hasVoted[id][msg.sender] = true;
        uint256 cast = ++votesCast[id];
        uint256 matching = ++tally[id][verdict];
        emit VoteCast(id, msg.sender, verdict);
        if (matching == MAJORITY) _settle(id, verdict, false);
        else if (cast == PANEL) _settle(id, Verdict.SPLIT, false);
    }

    /// @notice Anyone can trigger the 50/50 split once voting has closed, so funds can never stay frozen.
    function settleExpired(uint256 id) external nonReentrant inState(id, State.DISPUTED) {
        if (block.timestamp <= _escrows[id].disputedAt + DISPUTE_WINDOW) revert WrongState();
        _settle(id, Verdict.SPLIT, true);
    }

    function _settle(uint256 id, Verdict verdict, bool expired) private {
        Escrow storage e = _escrows[id];
        uint256 frozen = e.total - e.released;
        uint256 toFreelancer = verdict == Verdict.RELEASE ? frozen : verdict == Verdict.SPLIT ? frozen / 2 : 0;
        uint256 toClient = frozen - toFreelancer;

        e.state = State.RESOLVED;
        e.released += toFreelancer;
        e.refunded += toClient;

        emit DisputeResolved(id, verdict, toFreelancer, toClient, expired);
        if (toFreelancer > 0) {
            ledger.record(id, PaymentLedger.Kind.RELEASE, address(this), e.freelancer, toFreelancer, e.approvedCount);
            _pay(e.freelancer, toFreelancer);
        }
        if (toClient > 0) {
            ledger.record(id, PaymentLedger.Kind.REFUND, address(this), e.client, toClient, e.approvedCount);
            _pay(e.client, toClient);
        }
    }

    /// @dev Claim funds whose direct transfer failed (e.g. a contract wallet that reverted).
    function withdraw() external nonReentrant {
        uint256 amount = pendingWithdrawals[msg.sender];
        if (amount == 0) revert WrongState();
        pendingWithdrawals[msg.sender] = 0;
        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert NotAllowed();
    }

    function getEscrow(uint256 id) external view returns (Escrow memory) {
        return _escrows[id];
    }

    function getMilestones(uint256 id) external view returns (uint256[] memory amounts, uint8[] memory statuses) {
        amounts = _amounts[id];
        statuses = new uint8[](amounts.length);
        for (uint256 i; i < amounts.length; ++i) statuses[i] = uint8(_statuses[id][i]);
    }

    function _pay(address to, uint256 amount) private {
        (bool ok,) = to.call{value: amount, gas: 50_000}("");
        if (!ok) pendingWithdrawals[to] += amount;
    }
}
