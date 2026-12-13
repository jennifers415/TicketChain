// SPDX-License-Identifier: MIT
pragma solidity ^0.8.39;

import {TicketResale} from "../TicketResale.sol";

/// @notice TEST-ONLY malicious contract. It acts as a registered participant
///         and, when TicketResale sends it ETH (withdraw or refund), tries to
///         call the same function again from inside receive() to be paid twice.
contract ReentrancyAttacker {
    TicketResale public immutable victim;
    uint256 public reentryAttempts;
    bool public reentrySucceeded;
    bytes private reentryCall;

    constructor(TicketResale _target) {
        victim = _target;
    }

    function buyTicket(uint256 ticketId) external payable {
        victim.buyTicket{value: msg.value}(ticketId);
    }

    function listForResale(uint256 ticketId, uint256 price) external {
        victim.listForResale(ticketId, price);
    }

    function enterResaleDraw(uint256 ticketId) external payable {
        victim.enterResaleDraw{value: msg.value}(ticketId);
    }

    function attackWithdraw() external {
        reentryCall = abi.encodeWithSelector(TicketResale.withdraw.selector);
        victim.withdraw();
    }

    function attackRefund(uint256 allocationId) external {
        reentryCall = abi.encodeWithSelector(TicketResale.claimRefund.selector, allocationId);
        victim.claimRefund(allocationId);
    }

    /// Called when TicketResale sends ETH. Tries to re-enter once.
    /// A low-level call is used so a blocked re-entry is recorded instead of
    /// bubbling up, which lets the test inspect what happened.
    receive() external payable {
        if (reentryAttempts == 0 && reentryCall.length > 0) {
            reentryAttempts++;
            (bool ok, ) = address(victim).call(reentryCall);
            reentrySucceeded = ok;
        }
    }
}
