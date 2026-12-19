package tron

type VoteWitnessContract struct {
	ID                int64  `xorm:"id bigint autoincr pk"`
	TransactionHash   string `xorm:"transaction_hash char(64) notnull index"`
	BlockNumber       int64  `xorm:"block_number int index"`
	Timestamp         int64  `xorm:"timestamp int notnull index"`
	OwnerAddress      string `xorm:"owner_address varchar(1024) notnull"`
	VoteAddress       string `xorm:"vote_address varchar(1024) notnull"`
	VoteCount         int64  `xorm:"count bigint"`
	Support           bool   `xorm:"support bool"`
	VoteAddressNumber int    `xorm:"vote_address_number int"`
}

func (c VoteWitnessContract) TableName() string {
	return tableName("contract_vote_witness")
}
