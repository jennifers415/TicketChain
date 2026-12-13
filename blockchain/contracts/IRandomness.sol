// SPDX-License-Identifier: MIT
pragma solidity ^0.8.39;

/// @notice Minimal request/fulfill randomness interface, modelled on the
///         Chainlink VRF pattern: the consumer requests, the provider later
///         calls back with a random word for that request ID.
interface IRandomnessCoordinator {
    function requestRandomness() external returns (uint256 requestId);
}

interface IRandomnessConsumer {
    function fulfillRandomness(uint256 requestId, uint256 randomWord) external;
}
