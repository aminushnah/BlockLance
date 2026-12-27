// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Append-only record of value movements. Only the escrow that deployed it can write.
contract PaymentLedger {
    enum Kind { LOCK, RELEASE, REFUND }

    address public immutable escrow;
    uint256 public entryCount;

    event Entry(
        uint256 indexed escrowId,
        Kind kind,
        address indexed from,
        address indexed to,
        uint256 amount,
        uint256 milestone
    );

    error NotEscrow();

    constructor() {
        escrow = msg.sender;
    }

    function record(uint256 escrowId, Kind kind, address from, address to, uint256 amount, uint256 milestone)
        external
    {
        if (msg.sender != escrow) revert NotEscrow();
        entryCount++;
        emit Entry(escrowId, kind, from, to, amount, milestone);
    }
}
