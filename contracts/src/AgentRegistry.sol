// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice On-chain directory of each agent's two public keys: its keccak WOTS+/XMSS root and its
///         leanXMSS public key (both 32 bytes). Watchers read it to know which leanXMSS key to expect
///         for an agent's endorsements, and it updates when the guardian rotates keys or migrates scheme.
contract AgentRegistry {
    struct AgentKeys { bytes32 wotsRoot; bytes32 leanPk; bool registered; }

    mapping(address => AgentKeys) private _keys;

    event Registered(address indexed agent, bytes32 wotsRoot, bytes32 leanPk);

    error ZeroKey();

    /// @notice Register or update the caller's keys. Re-registering replaces them (rotation/migration).
    function register(bytes32 wotsRoot, bytes32 leanPk) external {
        if (wotsRoot == bytes32(0) || leanPk == bytes32(0)) revert ZeroKey();
        _keys[msg.sender] = AgentKeys(wotsRoot, leanPk, true);
        emit Registered(msg.sender, wotsRoot, leanPk);
    }

    function keysOf(address agent) external view returns (bytes32 wotsRoot, bytes32 leanPk, bool registered) {
        AgentKeys storage k = _keys[agent];
        return (k.wotsRoot, k.leanPk, k.registered);
    }

    function isRegistered(address agent) external view returns (bool) {
        return _keys[agent].registered;
    }
}
