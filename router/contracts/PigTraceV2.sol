pragma solidity ^0.4.25;

/* PigTraceV2 — the exp.abi interface, the one the lightnode (layer-zero oracle / justitia
 * lightnode) is built against. The genesis foundation accounts (the EOA Exchange multisig)
 * stay on the fork as the oracle signers; the contract set merges onward in one batch block.
 *
 * Event vocabulary (exactly exp.abi):
 *   newPig(string eventName, uint256 pigID, address currentAddress, uint256 birthTime,
 *          uint256 breed, uint256 weight, uint256 age, uint256 pigfactory)
 *   changePig(...)          transferPig(string eventName, address from, address to,
 *                            uint256 pigID, string buyRole, string sellRole,
 *                            string location, uint256 price)
 *   state(uint256 transfer, uint256 remove)
 *   create/change/transfer/remove(string eventName, uint256 id, uint256 state, uint256 time)
 * The lightnode decodes the FIRST STRING arg as the event name and keys the per-id trace
 * store by the "id" input of the base events — that is why these carry id/state explicitly.
 */
contract PigTraceV2 {
    struct Pig {
        address currentAddress;
        uint256 birthTime;
        uint256 breed;
        uint256 weight;
        uint256 age;
        uint256 pigFactory;
    }

    Pig[] pigs;
    mapping(uint256 => address) public pigToOwner;
    mapping(address => uint) public ownerPigCount;
    uint256 public currentIndex;
    uint256 public stateTransfer;
    uint256 public stateRemove;

    event newPig(string eventName, uint256 pigID, address currentAddress, uint256 birthTime, uint256 breed, uint256 weight, uint256 age, uint256 pigfactory);
    event changePig(string eventName, uint256 pigID, address currentAddress, uint256 changeTime, uint256 breed, uint256 newWeight, uint256 newAge, uint256 pigFactory);
    event transferPig(string eventName, address from, address to, uint256 pigID, string buyRole, string sellRole, string location, uint256 price);
    event state(uint256 transfer, uint256 remove);
    event create(string eventName, uint256 id, uint256 state, uint256 time);
    event change(string eventName, uint256 id, uint256 state, uint256 time);
    event transfer(string eventName, uint256 id, uint256 state, uint256 time);
    event remove(string eventName, uint256 id, uint256 state, uint256 time);

    function creatPig(uint256 _breed, uint256 _weight, uint256 _age, uint256 _pigFactory, uint256 _id) public returns (uint256) {
        if (pigs.length <= _id) {
            pigs.length = _id + 1;
        }
        pigs[_id] = Pig({
            currentAddress: msg.sender,
            birthTime: now,
            breed: _breed,
            weight: _weight,
            age: _age,
            pigFactory: _pigFactory
        });
        pigToOwner[_id] = msg.sender;
        ownerPigCount[msg.sender]++;
        if (_id + 1 > currentIndex) {
            currentIndex = _id + 1;
        }
        emit newPig("newPig", _id, msg.sender, now, _breed, _weight, _age, _pigFactory);
        emit create("create", _id, stateTransfer, now);
        return _id;
    }

    function changePigInfo(uint256 _id, uint256 _breed, uint256 _newWeight, uint256 _newAge, uint256 _pigFactory, uint256 _state) public returns (uint256) {
        require(pigToOwner[_id] == msg.sender);
        pigs[_id].birthTime = now;
        pigs[_id].breed = _breed;
        pigs[_id].weight = _newWeight;
        pigs[_id].age = _newAge;
        pigs[_id].pigFactory = _pigFactory;
        emit changePig("changePig", _id, msg.sender, now, _breed, _newWeight, _newAge, _pigFactory);
        emit change("change", _id, _state, now);
        return _id;
    }

    function transferPigInfo(address _from, address _to, uint256 _id, string _buyRole, string _sellRole, string _location, uint256 _value, uint256 _state) public returns (uint256) {
        require(pigToOwner[_id] == _from);
        ownerPigCount[_to]++;
        pigToOwner[_id] = _to;
        ownerPigCount[_from]--;
        emit transferPig("transferPig", _from, _to, _id, _buyRole, _sellRole, _location, _value);
        emit transfer("transfer", _id, _state, now);
        return _id;
    }

    function removes(uint256 _id) public returns (uint256) {
        require(pigToOwner[_id] == msg.sender);
        if (ownerPigCount[msg.sender] > 0) {
            ownerPigCount[msg.sender]--;
        }
        pigToOwner[_id] = address(0);
        emit remove("remove", _id, stateRemove, now);
        return _id;
    }

    function setStateValue(uint256 _transfer, uint256 _remove) public {
        stateTransfer = _transfer;
        stateRemove = _remove;
        emit state(_transfer, _remove);
    }

    function getStateValue() public view returns (uint256, uint256, uint256) {
        return (stateTransfer, stateRemove, pigs.length);
    }

    function getCurrentIndex() public view returns (uint256) {
        return currentIndex;
    }
}
