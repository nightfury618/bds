package kafka

import (
	"encoding/json"
	"io/ioutil"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/Shopify/sarama"
	"github.com/bsm/sarama-cluster"
	"github.com/jdcloud-bds/bds/common/log"
)

type ConsumerGroup struct {
	clusterConfig  *cluster.Config
	brokerList     []string
	groupID        string
	consumer       *cluster.Consumer
	messageChannel chan *Message
	errorChannel   chan *MessageError
	stopChannel    chan bool

	// REST source: when the broker list points at an http(s) endpoint the records are
	// read from the kafka-rest sink (GET <base>/topics/<topic>) instead of a Kafka
	// broker. The sink is the local stand-in for Kafka in this deployment - the
	// bds-tron node pushes every block into it (kafka.endpoint in its config).
	restBase    string
	restOffset  int
	restTopic   string
	restClient  *http.Client
	restRunning bool
}

type ConsumerGroupConfig struct {
	BrokerList   string
	BufferSize   int
	ClientID     string
	GroupID      string
	ReturnErrors bool
}

func NewConsumerGroup(cfg *ConsumerGroupConfig) (*ConsumerGroup, error) {
	consumerGroup := new(ConsumerGroup)
	consumerGroup.clusterConfig = cluster.NewConfig()
	consumerGroup.clusterConfig.Consumer.Return.Errors = cfg.ReturnErrors
	consumerGroup.clusterConfig.ClientID = cfg.ClientID

	consumerGroup.brokerList = strings.Split(cfg.BrokerList, ",")
	for _, b := range consumerGroup.brokerList {
		if strings.HasPrefix(strings.TrimSpace(b), "http://") || strings.HasPrefix(strings.TrimSpace(b), "https://") {
			consumerGroup.restBase = strings.TrimSuffix(strings.TrimSpace(b), "/")
			break
		}
	}
	consumerGroup.restClient = &http.Client{Timeout: 30 * time.Second}
	consumerGroup.groupID = cfg.GroupID
	consumerGroup.messageChannel = make(chan *Message, cfg.BufferSize)
	consumerGroup.errorChannel = make(chan *MessageError, cfg.BufferSize)
	consumerGroup.stopChannel = make(chan bool)

	return consumerGroup, nil
}

func (c *ConsumerGroup) MessageChannel() chan *Message {
	return c.messageChannel
}

func (c *ConsumerGroup) ErrorChannel() <-chan *MessageError {
	return c.errorChannel
}

func (c *ConsumerGroup) Start(topic string) error {
	log.Debug("kafka: topic %s", topic)
	if c.restBase != "" {
		c.restTopic = topic
		c.restRunning = true
		go c.receiveRESTMessages()
		return nil
	}
	var err error
	c.consumer, err = cluster.NewConsumer(c.brokerList, c.groupID, []string{topic}, c.clusterConfig)
	if err != nil {
		return err
	}

	go c.receiveMessages()
	if c.clusterConfig.Consumer.Return.Errors {
		go c.receiveErrors()
	}
	return nil
}

// receiveRESTMessages polls the kafka-rest sink and feeds the records that were
// appended since the last poll. The sink returns the whole topic as a JSON array.
func (c *ConsumerGroup) receiveRESTMessages() {
	url := c.restBase + "/topics/" + c.restTopic + "?offset=" + strconv.Itoa(c.restOffset) + "&limit=500"
	for c.restRunning {
		select {
		case stop := <-c.stopChannel:
			if stop {
				return
			}
		default:
		}
		resp, err := c.restClient.Get(url)
		if err != nil {
			log.Error("kafka(rest): read %s error: %v", url, err)
			time.Sleep(3 * time.Second)
			continue
		}
		body, err := ioutil.ReadAll(resp.Body)
		_ = resp.Body.Close()
		if err != nil {
			log.Error("kafka(rest): read %s error: %v", url, err)
			time.Sleep(3 * time.Second)
			continue
		}
		var records []json.RawMessage
		if err := json.Unmarshal(body, &records); err != nil {
			log.Error("kafka(rest): parse %s error: %v", url, err)
			time.Sleep(3 * time.Second)
			continue
		}
		for i := range records {
			c.messageChannel <- &Message{
				Topic:     c.restTopic,
				Partition: 0,
				Offset:    int64(c.restOffset + i),
				Data:      []byte(records[i]),
			}
		}
		if len(records) > 0 {
			log.Debug("kafka(rest): topic %s received %d record(s)", c.restTopic, len(records))
		}
		c.restOffset += len(records)
		time.Sleep(2 * time.Second)
	}
}

func (c *ConsumerGroup) Stop() {
	if c.restBase != "" {
		c.restRunning = false
		c.stopChannel <- true
		return
	}
	_ = c.consumer.Close()
	c.stopChannel <- true
	if c.clusterConfig.Consumer.Return.Errors {
		c.stopChannel <- true
	}
}

func (c *ConsumerGroup) MarkOffset(msg *Message) {
	c.consumer.MarkOffset(
		&sarama.ConsumerMessage{
			Topic:     msg.Topic,
			Partition: msg.Partition,
			Offset:    msg.Offset,
		}, "")
}

func (c *ConsumerGroup) receiveMessages() {
	for {
		select {
		case msg := <-c.consumer.Messages():
			log.Debug("kafka: topic %s receive data on partition %d offset %d length %d",
				msg.Topic, msg.Partition, msg.Offset, len(msg.Value))
			c.messageChannel <- &Message{
				Topic:     msg.Topic,
				Partition: msg.Partition,
				Offset:    msg.Offset,
				Key:       msg.Key,
				Data:      msg.Value,
			}
		case stop := <-c.stopChannel:
			if stop {
				return
			}
		}
	}
}

func (c *ConsumerGroup) receiveErrors() {
	for {
		select {
		case msg := <-c.consumer.Errors():
			log.Debug("kafka: receive error %s", msg.Error())
			c.errorChannel <- &MessageError{
				Error: msg,
			}
		case stop := <-c.stopChannel:
			if stop {
				return
			}
		}
	}
}
