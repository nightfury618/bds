pragma solidity ^0.4.25;

/* MergeGate — the NFT-gated merge at the bridge linkage.
 *
 * plasma/.git/gk/config:   merge = refs/heads/master   ## Or replace with HashId after deployment
 * This contract IS that HashId: after deployment its deploy tx hash is recorded via
 * setCommitHash(), and the merge ref of the bridge points at this contract instead of a
 * plain branch name.
 *
 * The gate asset is a token of the nested NFT (pigtrace). Its ownership is mirrored
 * OFFCHAIN by the lightnode (the trace store keyed by token id), so the bridge checks
 * both: the on-chain owner (pigToOwner) and the offchain record (the runner queries the
 * lightnode's /trace/getTraceInfo/{id} before accepting the merge leg).
 *
 *   canMerge(who)        view — true iff `who` owns the gate token on chain
 *   mergeGate(data)      the gate itself: reverts unless the caller owns the token,
 *                        records lastMerger and emits MergeApproved — the merge commit.
 */
contract PigTraceIface {
    function pigToOwner(uint256) public view returns (address);
}

contract MergeGate {
    address public nft;            // the nested NFT (pigtrace proxy)
    uint256 public gateToken;      // the token id that gates the merge
    bytes32 public commitHash;     // this contract's own deploy tx hash — the HashId
    address public lastMerger;

    event MergeApproved(address indexed who, uint256 indexed tokenId, bytes32 commitHash);

    function MergeGate(address _nft, uint256 _gateToken) public {
        nft = _nft;
        gateToken = _gateToken;
    }

    function setCommitHash(bytes32 _hash) public {
        commitHash = _hash;
    }

    function canMerge(address _who) public view returns (bool) {
        return PigTraceIface(nft).pigToOwner(gateToken) == _who;
    }

    function mergeGate(bytes32 _mergeData) public returns (bool) {
        require(canMerge(msg.sender), "MergeGate: caller does not own the gate token");
        lastMerger = msg.sender;
        emit MergeApproved(msg.sender, gateToken, _mergeData);
        return true;
    }
}
